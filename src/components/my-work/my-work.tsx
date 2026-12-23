"use client";

/**
 * My work (§282, redrawn in §290): your own to-dos, calm. A rail of places on the left (Unsorted, called Inbox until §372;
 * Today, Upcoming, your lists); on the right a title, one add box and the list. Everything else
 * waits until it's wanted: Board and Calendar sit behind a small switch by the title, list and
 * view options in its ⋯ menu, and an item's day, time, repeat and list are chips that only show
 * once you open it. The client tasks assigned to you sit under your own, in their own section,
 * and open their real card. Nobody else sees your items (src/server/my-work.ts).
 */

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { usePathname, useSearchParams, useRouter } from "next/navigation";
import { Menu, MenuButton, MenuItem, MenuItems, Popover, PopoverButton, PopoverPanel } from "@headlessui/react";
import {
  ArrowPathIcon,
  ArrowUpRightIcon,
  CalendarDaysIcon,
  CalendarIcon,
  CheckIcon,
  ChevronRightIcon,
  ClockIcon,
  EllipsisHorizontalIcon,
  HashtagIcon,
  InboxIcon,
  ListBulletIcon,
  PlusIcon,
  SunIcon,
  ViewColumnsIcon,
} from "@heroicons/react/24/outline";
import { useSession } from "next-auth/react";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/format";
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
import { dayLabel, nextMonday, timeLabel } from "@/lib/my-work/labels";
import { REPEATS, REPEAT_LABEL, type Repeat } from "@/lib/my-work/repeat";
import { dateToISO, isoToDate } from "@/lib/calendar-date";
import { Calendar } from "@/components/ui/easyui/calendar";
import { menuItem, menuPanel } from "@/components/ui/menu-styles";
import { Skeleton } from "@/components/ui/motion/skeleton";
import { MyWorkBoard } from "./my-work-board";
import { MyWorkCalendar } from "./my-work-calendar";
import { MakeTaskModal } from "./make-task-modal";
import { Modal } from "@/components/ui/modal";
import type { MyWorkItemDTO, MyWorkListDTO } from "@/types/my-work";

const MONO = "var(--font-mono), 'JetBrains Mono', 'SF Mono', Menlo, Consolas, monospace";
/** "0" hides the client tasks assigned to you; anything else shows them. Per browser. */
const TASKS_KEY = "foundry.myWork.withClientTasks";
/** Client tasks shown before "Show all": your own list stays the main thing. */
const CLIENT_SHOWN = 5;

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

export function MyWork() {
  const { data: session } = useSession();
  const userId = session?.user?.id;
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const view = viewFromParam(params.get("view"));
  const mode = modeFromParam(params.get("mode"));
  const today = localToday();

  const work = useMyWork();
  const tasksQuery = useTasks({ assigneeId: userId ?? "", limit: 100 }, { refetchOnFocus: false });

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
    `${pathname}?view=${encodeURIComponent(viewParam(v))}${m === "list" ? "" : `&mode=${m}`}`;
  const go = (v: MyWorkView) => router.replace(url(v, mode), { scroll: false });
  const setMode = (m: Mode) => router.replace(url(view, m), { scroll: false });

  const items = work.data?.items ?? [];
  const lists = work.data?.lists ?? [];
  const tasks = userId ? tasksQuery.data ?? [] : [];
  const activeList = view.kind === "list" ? lists.find((l) => l.id === view.listId) ?? null : null;
  // A list that was deleted (or a stale link) falls back to Today rather than an empty page.
  const effectiveView: MyWorkView = view.kind === "list" && work.data && !activeList ? { kind: "today" } : view;

  // HQ's header is drawn by the (hq) layout, so it stays put between HQ's places (§286).
  if (work.isError) {
    return (
      <p className="py-16 text-center text-sm text-[var(--text-3)]">
        {(work.error as Error)?.message || "My work couldn't be loaded."}
      </p>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-[208px_minmax(0,1fr)] lg:gap-10">
      <Rail
        // The Calendar is every list's days, so only a list stays picked in it.
        view={mode === "calendar" && effectiveView.kind !== "list" ? null : effectiveView}
        onGo={go}
        items={items}
        lists={lists}
        today={today}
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
  );
}

// ─── The rail ────────────────────────────────────────────────────────────────

function Rail({
  view,
  onGo,
  items,
  lists,
  today,
  loading,
}: {
  view: MyWorkView | null;
  onGo: (v: MyWorkView) => void;
  items: MyWorkItemDTO[];
  lists: MyWorkListDTO[];
  today: string;
  loading: boolean;
}) {
  const createList = useCreateMyWorkList();
  const toast = useToast();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");

  const fixed: { v: MyWorkView; label: string; icon: typeof InboxIcon }[] = [
    { v: { kind: "inbox" }, label: "Unsorted", icon: InboxIcon },
    { v: { kind: "today" }, label: "Today", icon: SunIcon },
    { v: { kind: "upcoming" }, label: "Upcoming", icon: CalendarDaysIcon },
  ];

  const submitList = async (e: FormEvent) => {
    e.preventDefault();
    const n = name.trim();
    if (!n || createList.isPending) return;
    const made = await createList.mutateAsync(n).catch((err: Error) => {
      toast.error("Couldn't add the list", err.message);
      return null;
    });
    if (!made) return;
    const { list } = made;
    setName("");
    setAdding(false);
    onGo({ kind: "list", listId: list.id });
  };

  const entry = (v: MyWorkView, label: string, Icon: typeof InboxIcon, key: string) => {
    const on = view !== null && sameView(v, view);
    // Your own open to-dos: client tasks have their own count, under the list.
    const count = loading ? 0 : viewCount(v, items, [], today, false);
    return (
      <button
        key={key}
        type="button"
        onClick={() => onGo(v)}
        aria-current={on ? "page" : undefined}
        className={cn(
          "flex h-9 shrink-0 items-center gap-2.5 rounded-[8px] px-2.5 text-left text-sm transition-colors lg:w-full",
          on
            ? "bg-[var(--surface-0)] font-medium text-[var(--text-1)] shadow-[var(--shadow-xs)]"
            : "text-[var(--text-2)] hover:bg-[var(--surface-2)] hover:text-[var(--text-1)]",
        )}
      >
        <Icon className={cn("size-4 shrink-0", on ? "text-[var(--brand-600)]" : "text-[var(--text-4)]")} aria-hidden />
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
    // Below lg the rail is one row that scrolls sideways, so the list starts near the top.
    <nav aria-label="My work" className="min-w-0">
      <div className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1 lg:sticky lg:top-4 lg:mx-0 lg:flex-col lg:overflow-visible lg:px-0 lg:pb-0">
        {fixed.map((f) => entry(f.v, f.label, f.icon, f.label))}
        <span className="mx-1 w-px shrink-0 bg-[var(--border-2)] lg:mx-2.5 lg:my-3 lg:h-px lg:w-auto" aria-hidden />
        {lists.map((l) => entry({ kind: "list", listId: l.id }, l.name, HashtagIcon, l.id))}
        {adding ? (
          <form onSubmit={submitList} className="flex h-9 shrink-0 items-center gap-2.5 rounded-[8px] bg-[var(--surface-0)] px-2.5 shadow-[0_0_0_1px_var(--brand-500),0_0_0_4px_var(--brand-focus-ring)] lg:w-full">
            <HashtagIcon className="size-4 shrink-0 text-[var(--brand-600)]" aria-hidden />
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
              className="w-32 min-w-0 flex-1 bg-transparent text-sm text-[var(--text-1)] !outline-none placeholder:text-[var(--text-4)] lg:w-auto"
            />
          </form>
        ) : (
          <button
            type="button"
            onClick={() => setAdding(true)}
            className="flex h-9 shrink-0 items-center gap-2.5 rounded-[8px] px-2.5 text-sm text-[var(--text-4)] transition-colors hover:bg-[var(--surface-2)] hover:text-[var(--text-2)] lg:w-full"
          >
            <PlusIcon className="size-4" aria-hidden />
            New list
          </button>
        )}
      </div>
    </nav>
  );
}

// ─── The pane ────────────────────────────────────────────────────────────────

function viewTitle(view: MyWorkView, list: MyWorkListDTO | null): string {
  if (view.kind === "list") return list?.name ?? "List";
  return view.kind === "inbox" ? "Unsorted" : view.kind === "today" ? "Today" : "Upcoming";
}

function emptyLine(view: MyWorkView): string {
  if (view.kind === "today") return "Nothing left for today.";
  if (view.kind === "inbox") return "Nothing unsorted.";
  if (view.kind === "upcoming") return "Nothing planned yet.";
  return "Nothing in this list yet.";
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
  const ownOpen = open.filter((r) => r.kind === "item");
  const clientRows = open.filter((r): r is Extract<MyWorkRow, { kind: "task" }> => r.kind === "task");
  const [openId, setOpenId] = useState<string | null>(null);
  const [showDone, setShowDone] = useState(false);
  const [allClient, setAllClient] = useState(false);
  const [renaming, setRenaming] = useState(false);
  // Board and Calendar edit an item in a dialog; the list opens it in place.
  const [editingId, setEditingId] = useState<string | null>(null);
  const editing = editingId ? items.find((i) => i.id === editingId) ?? null : null;
  const [makingTask, setMakingTask] = useState<MyWorkItemDTO | null>(null);
  const boardItems = useMemo(() => [...open, ...done].flatMap((r) => (r.kind === "item" ? [r.item] : [])), [open, done]);
  // The Calendar shows one list when you're in one, otherwise every list's days.
  const calendarItems = useMemo(
    () => (view.kind === "list" ? items.filter((i) => i.listId === view.listId) : items),
    [items, view],
  );
  const offersTasks = view.kind === "today" || view.kind === "upcoming" || mode === "calendar";
  const title = mode === "calendar" && view.kind !== "list" ? "Calendar" : viewTitle(view, list);

  const viewKey = viewParam(view);
  useEffect(() => setOpenId(null), [viewKey, mode]);

  // Every mode takes the full width under HQ's header. A list capped at a reading measure left a
  // wide empty band to its right on a big screen, under a header that runs edge to edge (§290).
  return (
    <section className="min-w-0">
      <header className="flex min-h-9 items-center justify-between gap-3 pb-4">
        {renaming && list ? (
          <RenameList list={list} onDone={() => setRenaming(false)} />
        ) : (
          <h2 className="min-w-0 truncate text-[22px] font-semibold tracking-[-0.015em] text-[var(--text-1)]">{title}</h2>
        )}
        <div className="flex shrink-0 items-center gap-1.5">
          <ModeSwitch mode={mode} setMode={setMode} />
          <PaneMenu
            list={view.kind === "list" ? list : null}
            offersTasks={offersTasks}
            withTasks={withTasks}
            setWithTasks={setWithTasks}
            onRename={() => setRenaming(true)}
            onListGone={onListGone}
          />
        </div>
      </header>

      <QuickAdd view={mode === "calendar" && view.kind !== "list" ? { kind: "today" } : view} lists={lists} today={today} />

      {editing ? (
        <Modal open onClose={() => setEditingId(null)} title="To-do" panelClassName="w-full max-w-xl">
          <div className="-mx-1">
            <ItemEditor
              item={editing}
              lists={lists}
              today={today}
              onClose={() => setEditingId(null)}
              onMakeTask={(it) => {
                setEditingId(null);
                setMakingTask(it);
              }}
            />
          </div>
        </Modal>
      ) : null}
      {makingTask ? <MakeTaskModal item={makingTask} onClose={() => setMakingTask(null)} onDone={() => setMakingTask(null)} /> : null}

      <div className="mt-5">
        {loading ? (
          <div className="space-y-2">
            <Skeleton className="h-11 rounded-[10px]" />
            <Skeleton className="h-11 rounded-[10px]" />
            <Skeleton className="h-11 rounded-[10px]" />
          </div>
        ) : mode === "calendar" ? (
          <MyWorkCalendar items={calendarItems} lists={lists} tasks={tasks} today={today} includeTasks={withTasks} onOpen={(i) => setEditingId(i.id)} />
        ) : mode === "board" ? (
          <MyWorkBoard
            items={boardItems}
            taskRows={clientRows}
            lists={lists}
            today={today}
            onOpen={(i) => setEditingId(i.id)}
          />
        ) : (
          <>
            {ownOpen.length === 0 ? (
              <EmptyState line={emptyLine(view)} />
            ) : view.kind === "upcoming" ? (
              groupByDay(ownOpen).map((g) => (
                <div key={g.date} className="mb-6 last:mb-0">
                  <SectionLabel>{dayLabel(g.date, today)}</SectionLabel>
                  <ItemList rows={g.rows} lists={lists} today={today} view={view} openId={openId} setOpenId={setOpenId} onMakeTask={setMakingTask} />
                </div>
              ))
            ) : (
              <ItemList rows={ownOpen} lists={lists} today={today} view={view} openId={openId} setOpenId={setOpenId} onMakeTask={setMakingTask} />
            )}

            {clientRows.length > 0 ? (
              <div className="mt-8">
                <SectionLabel count={clientRows.length}>Client work</SectionLabel>
                <ul className="overflow-hidden rounded-[12px] border border-[var(--border-2)] bg-[var(--surface-0)]">
                  {(allClient ? clientRows : clientRows.slice(0, CLIENT_SHOWN)).map((r) => (
                    <TaskRow key={r.key} row={r} today={today} view={view} />
                  ))}
                </ul>
                {clientRows.length > CLIENT_SHOWN ? (
                  <button
                    type="button"
                    onClick={() => setAllClient((a) => !a)}
                    className="mt-2 px-1 text-xs text-[var(--text-4)] transition-colors hover:text-[var(--text-1)]"
                  >
                    {allClient ? "Show fewer" : `Show all ${clientRows.length}`}
                  </button>
                ) : null}
              </div>
            ) : null}

            {done.length > 0 ? (
              <div className="mt-8">
                <button
                  type="button"
                  onClick={() => setShowDone((s) => !s)}
                  aria-expanded={showDone}
                  className="group flex items-center gap-1.5 px-1 pb-2 text-[11px] uppercase tracking-[0.1em] text-[var(--text-4)] transition-colors hover:text-[var(--text-2)]"
                  style={{ fontFamily: MONO }}
                >
                  <ChevronRightIcon className={cn("size-3 transition-transform", showDone && "rotate-90")} aria-hidden />
                  Completed · {done.length}
                </button>
                {showDone ? (
                  <ItemList rows={done} lists={lists} today={today} view={view} openId={openId} setOpenId={setOpenId} onMakeTask={setMakingTask} />
                ) : null}
              </div>
            ) : null}
          </>
        )}
      </div>
    </section>
  );
}

function SectionLabel({ children, count }: { children: ReactNode; count?: number }) {
  return (
    <p className="flex items-center gap-2 px-1 pb-2 text-[11px] uppercase tracking-[0.1em] text-[var(--text-4)]" style={{ fontFamily: MONO }}>
      <span>{children}</span>
      {count !== undefined ? <span className="tabular-nums">{count}</span> : null}
    </p>
  );
}

function EmptyState({ line }: { line: string }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-[12px] border border-dashed border-[var(--border-2)] px-6 py-10 text-center">
      <span className="flex size-9 items-center justify-center rounded-[10px] bg-[var(--brand-50)] text-[var(--brand-600)]">
        <CheckIcon className="size-5" aria-hidden />
      </span>
      <p className="text-sm text-[var(--text-3)]">{line}</p>
    </div>
  );
}

const MODES: { m: Mode; label: string; icon: typeof ListBulletIcon }[] = [
  { m: "list", label: "List", icon: ListBulletIcon },
  { m: "board", label: "Board", icon: ViewColumnsIcon },
  { m: "calendar", label: "Calendar", icon: CalendarIcon },
];

function ModeSwitch({ mode, setMode }: { mode: Mode; setMode: (m: Mode) => void }) {
  return (
    <div className="inline-flex rounded-[8px] border border-[var(--border-2)] bg-[var(--surface-1)] p-0.5" role="group" aria-label="View">
      {MODES.map(({ m, label, icon: Icon }) => (
        <button
          key={m}
          type="button"
          aria-pressed={mode === m}
          aria-label={label}
          title={label}
          onClick={() => setMode(m)}
          className={cn(
            "flex size-8 items-center justify-center rounded-[6px] transition-colors",
            mode === m ? "bg-[var(--surface-0)] text-[var(--brand-600)] shadow-[var(--shadow-xs)]" : "text-[var(--text-4)] hover:text-[var(--text-1)]",
          )}
        >
          <Icon className="size-4" aria-hidden />
        </button>
      ))}
    </div>
  );
}

/** A menu row for something that can't be undone: the house row, red. */
const MENU_ITEM_DANGER = menuItem.replace("text-[var(--text-2)]", "text-[var(--danger-500)]");

const ICON_BUTTON =
  "flex size-8 items-center justify-center rounded-[8px] text-[var(--text-4)] transition-colors hover:bg-[var(--surface-2)] hover:text-[var(--text-1)] data-[open]:bg-[var(--surface-2)] data-[open]:text-[var(--text-1)]";

function PaneMenu({
  list,
  offersTasks,
  withTasks,
  setWithTasks,
  onRename,
  onListGone,
}: {
  list: MyWorkListDTO | null;
  offersTasks: boolean;
  withTasks: boolean;
  setWithTasks: (on: boolean) => void;
  onRename: () => void;
  onListGone: () => void;
}) {
  const remove = useDeleteMyWorkList();
  if (!list && !offersTasks) return null;
  return (
    <Menu as="div" className="relative">
      <MenuButton className={ICON_BUTTON} aria-label="More options">
        <EllipsisHorizontalIcon className="size-5" aria-hidden />
      </MenuButton>
      <MenuItems anchor="bottom end" className={cn(menuPanel, "min-w-[200px]")}>
        {offersTasks ? (
          <MenuItem>
            <button type="button" className={cn(menuItem, "justify-between gap-3")} onClick={() => setWithTasks(!withTasks)}>
              Show client tasks
              {withTasks ? <CheckIcon className="size-4 text-[var(--brand-600)]" aria-hidden /> : null}
            </button>
          </MenuItem>
        ) : null}
        {list ? (
          <>
            <MenuItem>
              <button type="button" className={menuItem} onClick={onRename}>
                Rename list
              </button>
            </MenuItem>
            <MenuItem>
              <button
                type="button"
                className={MENU_ITEM_DANGER}
                onClick={() => {
                  if (!window.confirm(`Delete “${list.name}”? Its to-dos stay, in Unsorted.`)) return;
                  remove.mutate(list.id, { onSuccess: onListGone });
                }}
              >
                Delete list
              </button>
            </MenuItem>
          </>
        ) : null}
      </MenuItems>
    </Menu>
  );
}

function RenameList({ list, onDone }: { list: MyWorkListDTO; onDone: () => void }) {
  const rename = useRenameMyWorkList();
  const [name, setName] = useState(list.name);
  const commit = () => {
    const n = name.trim();
    if (n && n !== list.name) rename.mutate({ id: list.id, name: n });
    onDone();
  };
  return (
    <input
      autoFocus
      value={name}
      onChange={(e) => setName(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") commit();
        if (e.key === "Escape") onDone();
      }}
      maxLength={60}
      aria-label="List name"
      className="min-w-0 flex-1 rounded-[6px] bg-transparent px-1 -mx-1 text-[22px] font-semibold tracking-[-0.015em] text-[var(--text-1)] !outline-none ring-4 ring-[var(--brand-focus-ring)]"
    />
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

  // "n" anywhere on the page (not while typing) jumps to the add box. The page only, not the Desk.
  useEffect(() => {
    if (compact) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "n" || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName))) return;
      e.preventDefault();
      inputRef.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [compact]);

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
  const hints = parsed && (parsed.dueDate || parsed.dueTime || listName);

  return (
    <form onSubmit={submit}>
      {/* The whole box is the target: a press anywhere in it (but the Add button) puts the cursor
          in the field. On hover the edge darkens, a shadow comes up, and the + turns a quarter. */}
      <div
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest("input, button")) return;
          e.preventDefault();
          inputRef.current?.focus();
        }}
        className={cn(
          "group/add flex cursor-text items-center gap-2.5 border bg-[var(--surface-0)] px-3 transition-[border-color,box-shadow] duration-200 ease-out",
          "border-[var(--border-2)] hover:border-[var(--border-3)] hover:shadow-[var(--shadow-xs)]",
          "focus-within:border-[var(--brand-500)] focus-within:shadow-[0_0_0_4px_var(--brand-focus-ring)] focus-within:hover:border-[var(--brand-500)]",
          compact ? "h-9 rounded-[8px]" : "h-11 rounded-[12px]",
        )}
      >
        <PlusIcon
          className={cn(
            "size-4 shrink-0 text-[var(--text-4)] transition-[color,rotate] duration-200 ease-out",
            "group-hover/add:text-[var(--brand-600)] group-focus-within/add:text-[var(--brand-600)] motion-safe:group-hover/add:rotate-90",
          )}
          aria-hidden
        />
        <input
          ref={inputRef}
          autoFocus={autoFocus}
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={500}
          placeholder={compact ? "Add to my work" : "Add a to-do"}
          aria-label="Add to my work"
          // The box draws the focus ring, so the field draws none. `!` because the root layout's
          // global :focus-visible outline is unlayered and beats a plain Tailwind utility.
          className="min-w-0 flex-1 bg-transparent text-sm text-[var(--text-1)] !outline-none placeholder:text-[var(--text-4)]"
        />
        {hints ? (
          <span className="hidden shrink-0 items-center gap-1.5 sm:flex" aria-live="polite">
            {parsed.dueDate ? <Hint icon={CalendarIcon}>{dayLabel(parsed.dueDate, today)}</Hint> : null}
            {parsed.dueTime ? <Hint icon={ClockIcon}>{timeLabel(parsed.dueTime)}</Hint> : null}
            {listName ? <Hint icon={HashtagIcon}>{listName}</Hint> : null}
          </span>
        ) : !compact && !text ? (
          <span className="hidden shrink-0 text-xs text-[var(--text-4)] md:block">try “call Harry fri 3pm #Hiring”</span>
        ) : null}
        {text.trim() ? (
          <button type="submit" className="app-button app-button-primary app-button-xs" disabled={create.isPending}>
            Add
          </button>
        ) : null}
      </div>
      {create.isError ? <p className="mt-1.5 px-1 text-xs text-[var(--danger-500)]">{(create.error as Error).message}</p> : null}
    </form>
  );
}

function Hint({ icon: Icon, children }: { icon: typeof ClockIcon; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-[6px] bg-[var(--brand-50)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--brand-700)]">
      <Icon className="size-3" aria-hidden />
      {children}
    </span>
  );
}

// ─── Rows ────────────────────────────────────────────────────────────────────

function ItemList({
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
    <ul className="overflow-hidden rounded-[12px] border border-[var(--border-2)] bg-[var(--surface-0)]">
      {rows.map((r) =>
        r.kind === "item" ? (
          <ItemRow
            key={r.key}
            item={r.item}
            lists={lists}
            today={today}
            view={view}
            open={openId === r.item.id}
            onOpen={() => setOpenId(r.item.id)}
            onClose={() => setOpenId(null)}
            onMakeTask={onMakeTask}
          />
        ) : null,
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
        "flex size-[18px] shrink-0 items-center justify-center rounded-[5px] border transition-[background-color,border-color,transform] duration-150 active:scale-90",
        done
          ? "border-[var(--brand-600)] bg-[var(--brand-600)] text-white"
          : "border-[var(--text-4)] hover:border-[var(--brand-500)] hover:bg-[var(--brand-50)]",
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

/** The quiet line of facts on a row: "3pm · Fri 11 Dec · ↻ · Personal", late in red. */
function Meta({ item, lists, today, view }: { item: MyWorkItemDTO; lists: MyWorkListDTO[]; today: string; view: MyWorkView }) {
  const done = item.status === "DONE";
  const late = !done && item.dueDate !== null && item.dueDate < today;
  const list = item.listId && view.kind !== "list" ? lists.find((l) => l.id === item.listId) : null;
  const showDay = item.dueDate && !(view.kind === "today" && item.dueDate === today) && view.kind !== "upcoming";
  const bits: ReactNode[] = [];
  if (showDay) bits.push(<span key="d" className={late ? "text-[var(--danger-700)]" : undefined}>{dayLabel(item.dueDate!, today)}</span>);
  if (item.dueTime) bits.push(<span key="t">{timeLabel(item.dueTime)}</span>);
  if (item.repeat) bits.push(<ArrowPathIcon key="r" className="size-3.5" aria-label={REPEAT_LABEL[item.repeat as Repeat]} />);
  if (list) bits.push(<span key="l"># {list.name}</span>);
  if (bits.length === 0) return null;
  return (
    <span className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-4)] sm:shrink-0">
      {bits.map((b, i) => (
        <span key={i} className="flex items-center gap-2">
          {i > 0 ? <span aria-hidden>·</span> : null}
          {b}
        </span>
      ))}
    </span>
  );
}

function ItemRow({
  item,
  lists,
  today,
  view,
  open,
  onOpen,
  onClose,
  onMakeTask,
}: {
  item: MyWorkItemDTO;
  lists: MyWorkListDTO[];
  today: string;
  view: MyWorkView;
  open: boolean;
  onOpen: () => void;
  onClose: () => void;
  onMakeTask: (item: MyWorkItemDTO) => void;
}) {
  const update = useUpdateMyWorkItem();
  const done = item.status === "DONE";
  const toggle = () => update.mutate({ id: item.id, patch: { status: done ? "TODO" : "DONE", today } });

  if (open) {
    return (
      <li className="border-b border-[var(--border-2)] bg-[var(--surface-1)] last:border-b-0">
        <ItemEditor item={item} lists={lists} today={today} onClose={onClose} onMakeTask={onMakeTask} onToggle={toggle} />
      </li>
    );
  }

  return (
    <li className="group flex items-center gap-3 border-b border-[var(--border-2)] px-4 last:border-b-0 hover:bg-[var(--surface-1)]">
      <Tick done={done} label={done ? `Mark “${item.title}” not done` : `Mark “${item.title}” done`} onClick={toggle} />
      {/* On a phone the facts go under the title, so the title keeps the width. */}
      <button type="button" onClick={onOpen} className="flex min-h-12 min-w-0 flex-1 flex-col justify-center gap-1 py-2.5 text-left sm:flex-row sm:items-center sm:justify-start sm:gap-3">
        <span className="min-w-0 flex-1">
          <span className={cn("block break-words text-sm transition-colors", done ? "text-[var(--text-4)] line-through" : "text-[var(--text-1)]")}>
            {item.title}
          </span>
          {item.note ? <span className="mt-0.5 block truncate text-xs text-[var(--text-4)]">{item.note.split("\n")[0]}</span> : null}
        </span>
        <Meta item={item} lists={lists} today={today} view={view} />
      </button>
    </li>
  );
}

/** Clicks inside a Headless UI panel are portaled out of the editor, but still belong to it. */
function insidePortal(t: EventTarget | null): boolean {
  return t instanceof Element && Boolean(t.closest("#headlessui-portal-root"));
}

const CHIP =
  "inline-flex h-7 items-center gap-1.5 rounded-[6px] px-2 text-xs transition-colors hover:bg-[var(--surface-2)] data-[open]:bg-[var(--surface-2)]";
const CHIP_SET = "text-[var(--text-2)]";
const CHIP_UNSET = "text-[var(--text-4)] hover:text-[var(--text-2)]";

function ItemEditor({
  item,
  lists,
  today,
  onClose,
  onMakeTask,
  onToggle,
}: {
  item: MyWorkItemDTO;
  lists: MyWorkListDTO[];
  today: string;
  onClose: () => void;
  onMakeTask: (item: MyWorkItemDTO) => void;
  /** In the list, the tick stays on the open row. Not in the dialog, whose title says what it is. */
  onToggle?: () => void;
}) {
  const update = useUpdateMyWorkItem();
  const remove = useDeleteMyWorkItem();
  const [title, setTitle] = useState(item.title);
  const [note, setNote] = useState(item.note ?? "");
  const [timeOpen, setTimeOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const done = item.status === "DONE";

  const save = (patch: Parameters<typeof update.mutate>[0]["patch"]) => update.mutate({ id: item.id, patch });
  const commitText = () => {
    const t = title.trim();
    if (t && t !== item.title) save({ title: t });
    if ((note.trim() ? note : null) !== (item.note ?? null)) save({ note: note.trim() ? note : null });
  };
  // Latest values for the outside-click handler, without re-subscribing on every keystroke.
  const commitRef = useRef(commitText);
  commitRef.current = commitText;

  // In the list, a click anywhere else (or Escape) saves and closes; there is no Done button.
  useEffect(() => {
    if (!onToggle) return;
    const onDown = (e: PointerEvent) => {
      if (boxRef.current?.contains(e.target as Node) || insidePortal(e.target)) return;
      commitRef.current();
      onClose();
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [onClose, onToggle]);

  const list = item.listId ? lists.find((l) => l.id === item.listId) : null;
  const late = !done && item.dueDate !== null && item.dueDate < today;

  return (
    <div
      ref={boxRef}
      className="px-4 py-3"
      onKeyDown={(e) => {
        if (e.key === "Escape" && !insidePortal(e.target)) {
          commitText();
          onClose();
        }
      }}
    >
      <div className="flex items-center gap-3">
        {onToggle ? <Tick done={done} label={done ? "Mark not done" : "Mark done"} onClick={onToggle} /> : null}
        <input
          autoFocus
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={commitText}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              commitText();
              onClose();
            }
          }}
          maxLength={500}
          aria-label="Title"
          className="min-h-8 min-w-0 flex-1 bg-transparent text-sm font-medium text-[var(--text-1)] !outline-none placeholder:text-[var(--text-4)]"
        />
      </div>
      <textarea
        value={note}
        onChange={(e) => setNote(e.target.value)}
        onBlur={commitText}
        rows={1}
        maxLength={20000}
        placeholder="Notes"
        aria-label="Notes"
        className={cn(
          "block w-full resize-none bg-transparent py-0.5 text-[13px] leading-5 text-[var(--text-2)] !outline-none [field-sizing:content] placeholder:text-[var(--text-4)]",
          onToggle && "pl-[30px]",
        )}
      />

      <div className={cn("mt-2.5 flex flex-wrap items-center gap-1", onToggle && "pl-[26px]")}>
        <DayChip value={item.dueDate} today={today} late={late} onChange={(v) => save(v ? { dueDate: v } : { dueDate: null, dueTime: null, repeat: null })} />

        {item.dueDate ? (
          item.dueTime || timeOpen ? (
            <label className={cn(CHIP, CHIP_SET, "cursor-pointer focus-within:bg-[var(--surface-2)]")}>
              <ClockIcon className="size-3.5" aria-hidden />
              <input
                type="time"
                autoFocus={timeOpen && !item.dueTime}
                value={item.dueTime ?? ""}
                onChange={(e) => save({ dueTime: e.target.value || null })}
                onBlur={() => setTimeOpen(false)}
                onClick={(e) => {
                  try {
                    e.currentTarget.showPicker?.();
                  } catch {
                    /* typing still works */
                  }
                }}
                aria-label="Time"
                // The chip's own clock is the only one: the browser's picker icon is hidden.
                className="cursor-pointer bg-transparent text-xs [field-sizing:content] text-[var(--text-2)] !outline-none [&::-webkit-calendar-picker-indicator]:hidden"
              />
            </label>
          ) : (
            <button type="button" className={cn(CHIP, CHIP_UNSET)} onClick={() => setTimeOpen(true)}>
              <ClockIcon className="size-3.5" aria-hidden />
              Time
            </button>
          )
        ) : null}

        {item.dueDate ? (
          <ChipMenu
            label={item.repeat ? REPEAT_LABEL[item.repeat as Repeat] : "Repeat"}
            icon={ArrowPathIcon}
            set={Boolean(item.repeat)}
            options={[{ value: "", label: "Doesn't repeat" }, ...REPEATS.map((r) => ({ value: r, label: REPEAT_LABEL[r] }))]}
            value={item.repeat ?? ""}
            onChange={(v) => save({ repeat: (v || null) as Repeat | null })}
          />
        ) : null}

        <ChipMenu
          label={list?.name ?? "List"}
          icon={HashtagIcon}
          set={Boolean(list)}
          options={[{ value: "", label: "No list" }, ...lists.map((l) => ({ value: l.id, label: l.name }))]}
          value={item.listId ?? ""}
          onChange={(v) => save({ listId: v || null })}
        />

        <span className="flex-1" />

        <Menu as="div" className="relative">
          <MenuButton className={cn(ICON_BUTTON, "size-7")} aria-label="More for this to-do">
            <EllipsisHorizontalIcon className="size-4" aria-hidden />
          </MenuButton>
          <MenuItems anchor="bottom end" className={cn(menuPanel, "min-w-[200px]")}>
            <MenuItem>
              <button type="button" className={menuItem} onClick={() => onMakeTask(item)}>
                Make it a client task
              </button>
            </MenuItem>
            <MenuItem>
              <button
                type="button"
                className={MENU_ITEM_DANGER}
                onClick={() => remove.mutate(item.id, { onSuccess: onClose })}
              >
                Delete
              </button>
            </MenuItem>
          </MenuItems>
        </Menu>
      </div>
    </div>
  );
}

function DayChip({
  value,
  today,
  late,
  onChange,
}: {
  value: string | null;
  today: string;
  late: boolean;
  onChange: (v: string | null) => void;
}) {
  const quick: { label: string; v: string | null }[] = [
    { label: "Today", v: today },
    { label: "Tomorrow", v: addDays(today, 1) },
    { label: "Next week", v: nextMonday(today) },
  ];
  return (
    <Popover className="relative">
      <PopoverButton className={cn(CHIP, value ? (late ? "text-[var(--danger-700)]" : CHIP_SET) : CHIP_UNSET, "focus:outline-none")}>
        <CalendarIcon className="size-3.5" aria-hidden />
        {value ? dayLabel(value, today) : "Day"}
      </PopoverButton>
      <PopoverPanel anchor="bottom start" className={cn(menuPanel, "w-[300px]")}>
        {({ close }) => (
          <div>
            <div className="flex items-center gap-1 px-1 pb-2">
              {quick.map((q) => (
                <button
                  key={q.label}
                  type="button"
                  className={cn(
                    "rounded-[6px] px-2 py-1 text-xs transition-colors",
                    value === q.v ? "bg-[var(--brand-50)] font-medium text-[var(--brand-700)]" : "text-[var(--text-2)] hover:bg-[var(--surface-1)]",
                  )}
                  onClick={() => {
                    onChange(q.v);
                    close();
                  }}
                >
                  {q.label}
                </button>
              ))}
              {value ? (
                <button
                  type="button"
                  className="ml-auto rounded-[6px] px-2 py-1 text-xs text-[var(--text-4)] transition-colors hover:bg-[var(--surface-1)] hover:text-[var(--text-2)]"
                  onClick={() => {
                    onChange(null);
                    close();
                  }}
                >
                  Clear
                </button>
              ) : null}
            </div>
            <Calendar
              mode="single"
              locale="en-GB"
              weekStartsOn={1}
              value={value ? isoToDate(value) : null}
              onChange={(d) => {
                onChange(d ? dateToISO(d) : null);
                close();
              }}
            />
          </div>
        )}
      </PopoverPanel>
    </Popover>
  );
}

function ChipMenu({
  label,
  icon: Icon,
  set,
  options,
  value,
  onChange,
}: {
  label: string;
  icon: typeof ClockIcon;
  set: boolean;
  options: { value: string; label: string }[];
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <Menu as="div" className="relative">
      <MenuButton className={cn(CHIP, set ? CHIP_SET : CHIP_UNSET, "focus:outline-none")}>
        <Icon className="size-3.5" aria-hidden />
        <span className="max-w-[140px] truncate">{label}</span>
      </MenuButton>
      <MenuItems anchor="bottom start" className={cn(menuPanel, "min-w-[180px]")}>
        {options.map((o) => (
          <MenuItem key={o.value || "none"}>
            <button type="button" className={cn(menuItem, "justify-between gap-3")} onClick={() => onChange(o.value)}>
              <span className="truncate">{o.label}</span>
              {o.value === value ? <CheckIcon className="size-4 shrink-0 text-[var(--brand-600)]" aria-hidden /> : null}
            </button>
          </MenuItem>
        ))}
      </MenuItems>
    </Menu>
  );
}

const TASK_STATUS: Record<string, string> = { DOING: "Doing", IN_REVIEW: "In review", UI_DONE: "UI done", TODO: "To do" };

function TaskRow({ row, today, view }: { row: Extract<MyWorkRow, { kind: "task" }>; today: string; view: MyWorkView }) {
  const t = row.task;
  const late = row.date !== null && row.date < today;
  const showDay = row.date && !(view.kind === "today" && row.date === today);
  return (
    <li className="border-b border-[var(--border-2)] last:border-b-0">
      <Link href={row.href} className="group flex min-h-12 items-center gap-3 px-4 py-2.5 transition-colors hover:bg-[var(--surface-1)]">
        {/* Not a tick: a client task is finished on its own board, not from here. */}
        <span className="size-[18px] shrink-0 rounded-[5px] border border-dashed border-[var(--text-4)]" aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="block break-words text-sm text-[var(--text-1)]">{t.title}</span>
          <span className="mt-0.5 block truncate text-xs text-[var(--text-4)]">
            {t.client.name} · {TASK_STATUS[t.status] ?? "To do"}
            {/* On a phone the day joins this line rather than taking the title's width. */}
            {showDay ? <span className={cn("sm:hidden", late && "text-[var(--danger-700)]")}> · {dayLabel(row.date!, today)}</span> : null}
          </span>
        </span>
        {showDay ? <span className={cn("hidden shrink-0 text-xs sm:inline", late ? "text-[var(--danger-700)]" : "text-[var(--text-4)]")}>{dayLabel(row.date!, today)}</span> : null}
        <ArrowUpRightIcon className="size-3.5 shrink-0 text-[var(--text-4)] opacity-0 transition-opacity group-hover:opacity-100" aria-hidden />
      </Link>
    </li>
  );
}
