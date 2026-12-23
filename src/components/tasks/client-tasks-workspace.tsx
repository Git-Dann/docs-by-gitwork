"use client";

import { usePublicLink } from "@/components/brand/workspace-identity-context";
import { blockSpan } from "@/lib/gantt-span";
import { useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowLeftIcon,
  ArrowTopRightOnSquareIcon,
  PaperAirplaneIcon,
  PlusIcon,
  ArrowUpTrayIcon,
  Squares2X2Icon,
  ListBulletIcon,
  CalendarDaysIcon,
  TagIcon,
  ViewColumnsIcon,
  ArchiveBoxIcon,
  ShareIcon,
  CheckIcon,
  ClipboardDocumentIcon,
  VideoCameraIcon,
  XMarkIcon,
  PencilSquareIcon,
  TrashIcon,
  RocketLaunchIcon,
  ChevronDownIcon,
  ArrowDownTrayIcon,
  ClipboardDocumentListIcon,
} from "@heroicons/react/24/outline";
import { cn, formatDate, taskRef } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { usePermissions } from "@/hooks/use-permissions";
import { useClientDetail, useClientMeetings } from "@/hooks/use-proposals";
import {
  useTasks,
  useUpdateTask,
  useFeatureBlocks,
  useBoardColumns,
  useReleases,
  useDeleteFeatureBlock,
  useMilestones,
  useTimelineShare,
  useSetTimelineShare,
} from "@/hooks/use-tasks";
import { buildTaskStatusCounts } from "@/types/tasks";
import type { FeatureBlockDTO, MilestoneDTO, TaskDTO } from "@/types/tasks";
import { getClientMeeting, listTasks, type ScribeMeeting } from "@/lib/api";
import { useToast } from "@/components/ui/toast";
import { TaskBoard } from "@/components/tasks/task-board";
import { TaskList } from "@/components/tasks/task-list";
import type { GanttBlock, GanttMilestone } from "@/components/tasks/gantt-chart";
import { TaskFormModal } from "@/components/tasks/task-form";
import { TaskDetailDrawer } from "@/components/tasks/task-detail-drawer";
import { FeatureBlockFormModal } from "@/components/tasks/feature-block-form";
import { MilestoneFormModal } from "@/components/tasks/milestone-form";
import { ReleasesModal } from "@/components/tasks/releases-modal";
import { Segmented } from "@/components/ui/segmented";
import { releaseLabel, releaseSpan } from "@/lib/tasks/releases";
import { TaskBatchBar } from "@/components/tasks/task-batch-bar";
import { TaskImportModal } from "@/components/tasks/task-import-modal";
import { PasteTaskListModal } from "@/components/tasks/paste-task-list-modal";
import { Menu, MenuButton, MenuItem, MenuItems } from "@headlessui/react";
import { menuItem, menuPanel } from "@/components/ui/menu-styles";
import { tasksToCsv } from "@/lib/tasks/task-csv";
import { isStuck } from "@/lib/tasks/stuck";
import { ProjectUpdateComposer } from "@/components/tasks/project-update-composer";
import { TaskFilterBar, EMPTY_FILTERS, type TaskFilters } from "@/components/tasks/task-filter-bar";
import { PlanHealthStrip, type PlanFilter } from "@/components/tasks/plan-health-strip";
import { BoardColumnsModal } from "@/components/tasks/board-columns-modal";
import type { BoardColumnDef } from "@/lib/tasks/board-columns";
import { SkeletonBlock } from "@/components/ui/motion/skeleton";

const NO_COLUMNS: BoardColumnDef[] = [];

// The Gantt (day-scale axis, zoom, dependency rendering) is the heaviest of the
// three views and only shown behind the "gantt" tab — load it on demand so the
// default board/list views don't carry its weight in the initial chunk. It's
// client-only here (interactive, behind a tab), so ssr:false is free.
const GanttChart = dynamic(
  () => import("@/components/tasks/gantt-chart").then((m) => m.GanttChart),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-64 items-center justify-center text-sm text-[var(--text-4)]">
        Loading timeline…
      </div>
    ),
  },
);

type View = "board" | "list" | "gantt" | "archived";

export function ClientTasksWorkspace({ slug }: { slug: string }) {
  const { data, isPending: clientLoading } = useClientDetail(slug);
  const client = data?.client;
  const clientId = client?.id ?? null;

  const [view, setView] = useState<View>("board");
  const [filters, setFilters] = useState<TaskFilters>(EMPTY_FILTERS);
  // The plan strip's "Show them": a fixed set of task ids (stale planned / unplanned).
  const [planFilter, setPlanFilter] = useState<{ kind: PlanFilter; ids: Set<string> }>({
    kind: null,
    ids: new Set(),
  });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [creatingTask, setCreatingTask] = useState(false);
  const [importing, setImporting] = useState(false);
  const [pastingList, setPastingList] = useState(false);
  const [managingCategories, setManagingCategories] = useState(false);
  const [managingColumns, setManagingColumns] = useState(false);
  const [managingReleases, setManagingReleases] = useState(false);
  const [ganttGroup, setGanttGroup] = useState<"categories" | "releases">("categories");
  const [pushingToSlack, setPushingToSlack] = useState(false);
  const [openTaskId, setOpenTaskId] = useState<string | null>(null);
  const [scribeSourceTask, setScribeSourceTask] = useState<TaskDTO | null>(null);
  // Deep-link sync: lets Slack standup cards (and any other shared URL) jump
  // straight to a task by opening the drawer on mount. Clearing the param on
  // drawer close keeps the URL tidy for back-button navigation.
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  useEffect(() => {
    const fromUrl = searchParams.get("task");
    if (fromUrl) setOpenTaskId(fromUrl);
    const sourceMeetingId = searchParams.get("sourceMeeting");
    if (sourceMeetingId) {
      setFilters((prev) =>
        prev.sourceMeetingIds.includes(sourceMeetingId)
          ? prev
          : { ...prev, sourceMeetingIds: [sourceMeetingId] },
      );
    }
    // Only when the URL changes: opening the drawer by hand shouldn't fight it.
  }, [searchParams]);
  const closeTaskDrawer = () => {
    setOpenTaskId(null);
    if (searchParams.get("task")) {
      router.replace(pathname, { scroll: false });
    }
  };
  const [blockModal, setBlockModal] = useState<{ open: boolean; block: FeatureBlockDTO | null }>({
    open: false,
    block: null,
  });
  const [milestoneModal, setMilestoneModal] = useState<{ open: boolean; milestone: MilestoneDTO | null }>({
    open: false,
    milestone: null,
  });

  // Done tasks are capped to the last 90 days by default (payload trim); flip to
  // load the full history on demand. Only meaningful on the board/list views.
  const [allDone, setAllDone] = useState(false);
  const { data: tasks = [], isPending: tasksLoading } = useTasks({
    clientId: clientId ?? undefined,
    doneWithinDays: allDone ? "all" : undefined,
  }, { enabled: Boolean(clientId) }); // without it, the first request asked for every client's tasks
  const updateTask = useUpdateTask();
  const toast = useToast();
  const { data: blocks = [] } = useFeatureBlocks(clientId);
  const { data: boardColumns = NO_COLUMNS } = useBoardColumns(clientId);
  const { data: releases = [] } = useReleases(clientId);
  const { data: milestones = [] } = useMilestones(clientId);
  const { data: meetingsData } = useClientMeetings(slug, Boolean(clientId));
  // Archived tab: only-archived tasks, fetched lazily when the tab is open.
  const { data: archivedTasks = [], isPending: archivedLoading } = useTasks(
    { clientId: clientId ?? undefined, archived: true },
    { enabled: view === "archived" && Boolean(clientId) },
  );

  useEffect(() => {
    const validCategoryIds = new Set(blocks.map((block) => block.id));
    setFilters((current) => {
      const categoryIds = current.categoryIds.filter((id) => id === "none" || validCategoryIds.has(id));
      return categoryIds.length === current.categoryIds.length ? current : { ...current, categoryIds };
    });
  }, [blocks]);

  // Board + List honour the search/filter bar; Gantt always shows everything.
  const filtered = useMemo(() => {
    const q = filters.q.trim().toLowerCase();
    const cat = new Set(filters.categoryIds);
    const asg = new Set(filters.assigneeIds);
    const pri = new Set(filters.priorities);
    const lbl = new Set(filters.labels);
    const src = new Set(filters.sourceMeetingIds);
    return tasks.filter((t) => {
      if (planFilter.kind && !planFilter.ids.has(t.id)) return false;
      if (q && !(t.title.toLowerCase().includes(q) || taskRef(t.id).toLowerCase().includes(q))) return false;
      if (cat.size && !cat.has(t.featureBlock?.id ?? "none")) return false;
      if (asg.size && !t.assignees.some((a) => asg.has(a.id))) return false;
      if (pri.size && !pri.has(t.priority)) return false;
      if (lbl.size && !(t.label && lbl.has(t.label))) return false;
      if (src.size && (!t.scribeSource || !src.has(t.scribeSource.meetingId))) return false;
      if (filters.flagged && !t.flag) return false;
      if (filters.stuck && !isStuck(t)) return false;
      return true;
    });
  }, [tasks, filters, planFilter]);

  // Bulk actions only ever cover rows on screen: a filter or a refresh drops the rest.
  const selectable = view === "archived" ? archivedTasks : filtered;
  useEffect(() => {
    const ids = new Set(selectable.map((t) => t.id));
    setSelected((s) => ([...s].every((id) => ids.has(id)) ? s : new Set([...s].filter((id) => ids.has(id)))));
  }, [selectable]);

  // Only dated blocks become Gantt bars; undated ones are board-only groupings.
  // A section shows on the Gantt once it has a span: explicit start/end, or — when
  // undated — derived from the date range of its tasks' due dates.
  const ganttBlocks: GanttBlock[] = useMemo(
    () =>
      blocks
        .map((b): GanttBlock | null => {
          const blockTasks = tasks.filter((t) => t.featureBlock?.id === b.id);
          const span = blockSpan(b, blockTasks.map((t) => t.dueDate));
          if (!span) return null;
          // Shared helper, not a local loop: it also coalesces the retired UI_DONE
          // status into In Review. This was the one of the three Gantt feeders that
          // hand-rolled the count, so a legacy UI_DONE row would have incremented a
          // key that no longer exists — NaN into the segment widths, and the whole
          // bar renders blank rather than slightly wrong.
          const statusCounts = buildTaskStatusCounts(blockTasks);
          // DONE is capped in the fetch (last 90 days by default), so trust the
          // block's authoritative all-time doneCount for the Gantt's Done segment
          // rather than the windowed live count. Non-DONE is never capped.
          statusCounts.DONE = b.doneCount;
          return {
            id: b.id,
            name: b.name,
            startDate: span.startDate,
            endDate: span.endDate,
            estimated: span.estimated,
            color: b.color,
            progress: b.progress,
            tasks: blockTasks.map((t) => ({ title: t.title, done: t.status === "DONE" })),
            statusCounts,
          };
        })
        .filter((b): b is GanttBlock => b !== null),
    [blocks, tasks],
  );

  // The same timeline, grouped by the release a task ships in (src/lib/tasks/releases.ts).
  const releaseGanttBlocks: GanttBlock[] = useMemo(
    () =>
      releases
        .map((r): GanttBlock | null => {
          const releaseTasks = tasks.filter((t) => t.release?.id === r.id && !t.parentId);
          const span = releaseSpan(r, releaseTasks);
          if (!span) return null;
          const statusCounts = buildTaskStatusCounts(releaseTasks);
          // Same reason as the categories above: DONE is windowed in the fetch, the release's
          // own count is all-time.
          statusCounts.DONE = r.doneCount;
          return {
            id: r.id,
            name: releaseLabel(r),
            startDate: span.startDate,
            endDate: span.endDate,
            estimated: span.estimated,
            progress: r.taskCount ? Math.round((r.doneCount / r.taskCount) * 100) : 0,
            tasks: releaseTasks.map((t) => ({ title: t.title, done: t.status === "DONE" })),
            statusCounts,
            docUrl: r.docUrl,
          };
        })
        .filter((b): b is GanttBlock => b !== null),
    [releases, tasks],
  );
  // Grouping by release only makes sense once the client has releases.
  const byRelease = ganttGroup === "releases" && releases.length > 0;

  const ganttMilestones: GanttMilestone[] = useMemo(
    () => milestones.map((m) => ({ id: m.id, name: m.name, date: m.date, color: m.color })),
    [milestones],
  );

  /** The board's tasks come without descriptions, so ask for them before writing the file. */
  async function exportCsv() {
    const archived = view === "archived";
    try {
      const full = await listTasks({
        clientId: clientId ?? undefined,
        archived,
        doneWithinDays: allDone ? "all" : undefined,
        descriptions: true,
      });
      const byId = new Map(full.map((t) => [t.id, t.description]));
      downloadTasksCsv(slug, (archived ? archivedTasks : filtered).map((t) => ({ ...t, description: byId.get(t.id) ?? null })));
    } catch (e) {
      toast.error("Couldn't export the tasks", e instanceof Error ? e.message : undefined);
    }
  }

  function switchView(v: View) {
    setView(v);
    setSelected(new Set()); // selection is list-view only
  }
  function toggleSelect(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  if (clientLoading || !client) {
    return <SkeletonBlock />;
  }

  return (
    <div className="space-y-4">
      {/* Toolbar — back-to-client · view toggle · actions (page title lives in the AppShell band) */}
      <div className="flex flex-wrap items-center gap-2">
        <Link
          href={`/app/portal/${slug}`}
          className="inline-flex items-center gap-1.5 rounded-[8px] border border-[var(--border-2)] bg-white px-2.5 py-2 text-xs font-medium text-[var(--text-3)] transition hover:bg-[var(--surface-1)] hover:text-[var(--text-1)]"
        >
          <ArrowLeftIcon className="h-3.5 w-3.5" />
          {client.name}
        </Link>

        <div className="inline-flex overflow-hidden rounded-[8px] border border-[var(--border-2)]">
          <ViewTab active={view === "board"} onClick={() => switchView("board")} icon={<Squares2X2Icon className="h-4 w-4" />}>
            Board
          </ViewTab>
          <ViewTab active={view === "list"} onClick={() => switchView("list")} icon={<ListBulletIcon className="h-4 w-4" />} borderLeft>
            List
          </ViewTab>
          <ViewTab active={view === "gantt"} onClick={() => switchView("gantt")} icon={<CalendarDaysIcon className="h-4 w-4" />} borderLeft>
            Gantt
          </ViewTab>
          <ViewTab active={view === "archived"} onClick={() => switchView("archived")} icon={<ArchiveBoxIcon className="h-4 w-4" />} borderLeft>
            Archived
          </ViewTab>
        </div>

        <div className="ml-auto flex flex-wrap items-center gap-2">
          {view === "gantt" ? (
            <>
              <TimelineShareControl slug={slug} />
              <Button
                type="button"
                variant="secondary"
                leadingIcon={<PlusIcon className="h-4 w-4" />}
                onClick={() => setMilestoneModal({ open: true, milestone: null })}
              >
                New milestone
              </Button>
              <Button
                type="button"
                variant="secondary"
                leadingIcon={<PlusIcon className="h-4 w-4" />}
                onClick={() => setBlockModal({ open: true, block: null })}
              >
                New category
              </Button>
            </>
          ) : null}
          <Button
            type="button"
            variant="secondary"
            leadingIcon={<PaperAirplaneIcon className="h-4 w-4" />}
            onClick={() => setPushingToSlack(true)}
          >
            Push to Slack
          </Button>
          <Menu as="div" className="relative">
            <MenuButton className="app-button app-button-secondary app-button-sm inline-flex items-center gap-1.5">
              <ArrowUpTrayIcon className="h-4 w-4" />
              Import / export
              <ChevronDownIcon className="h-3.5 w-3.5 text-[var(--text-4)]" />
            </MenuButton>
            <MenuItems anchor="bottom end" className={cn(menuPanel, "min-w-[220px]")}>
              <MenuItem>
                <button type="button" className={cn(menuItem, "gap-2")} onClick={() => setPastingList(true)}>
                  <ClipboardDocumentListIcon className="h-4 w-4 text-[var(--text-4)]" />
                  Paste a list of tasks
                </button>
              </MenuItem>
              <MenuItem>
                <button type="button" className={cn(menuItem, "gap-2")} onClick={() => setImporting(true)}>
                  <ArrowUpTrayIcon className="h-4 w-4 text-[var(--text-4)]" />
                  Import CSV…
                </button>
              </MenuItem>
              <MenuItem>
                <button
                  type="button"
                  className={cn(menuItem, "gap-2")}
                  onClick={() => void exportCsv()}
                >
                  <ArrowDownTrayIcon className="h-4 w-4 text-[var(--text-4)]" />
                  Export CSV ({(view === "archived" ? archivedTasks : filtered).length})
                </button>
              </MenuItem>
            </MenuItems>
          </Menu>
          <Button
            type="button"
            variant="primary"
            leadingIcon={<PlusIcon className="h-4 w-4" />}
            onClick={() => setCreatingTask(true)}
          >
            New task
          </Button>
        </div>
      </div>

      {/* Search + filters (board + list only) */}
      {view !== "gantt" && view !== "archived" ? (
        <div className="flex flex-wrap items-center gap-2">
          <TaskFilterBar
            tasks={tasks}
            categories={blocks}
            sourceMeetings={meetingsData?.meetings ?? []}
            value={filters}
            onChange={setFilters}
            onManageCategories={() => setManagingCategories(true)}
          />
          <Button
            type="button"
            variant="secondary"
            leadingIcon={<TagIcon className="h-4 w-4" />}
            onClick={() => setManagingCategories(true)}
          >
            Categories
          </Button>
          {clientId ? (
            <Button
              type="button"
              variant="secondary"
              leadingIcon={<RocketLaunchIcon className="h-4 w-4" />}
              onClick={() => setManagingReleases(true)}
            >
              Releases
            </Button>
          ) : null}
          {view === "board" && clientId ? (
            <Button
              type="button"
              variant="secondary"
              leadingIcon={<ViewColumnsIcon className="h-4 w-4" />}
              onClick={() => setManagingColumns(true)}
            >
              Columns
            </Button>
          ) : null}
          {/* How much recent work landed on the plan — one line, silent when the board is healthy. */}
          <div className="ml-auto">
            <PlanHealthStrip
              tasks={tasks}
              blocks={blocks}
              clientName={client.name}
              filter={planFilter.kind}
              onFilter={(kind, ids) => {
                setPlanFilter({ kind, ids: new Set(ids) });
                // The list is where these get dealt with: select, then move or close in bulk.
                if (kind) switchView("list");
              }}
            />
          </div>
        </div>
      ) : null}

      {/* Content */}
      {view === "archived" ? (
        archivedLoading ? (
          <SkeletonBlock />
        ) : archivedTasks.length === 0 ? (
          <div className="rounded-[10px] border border-dashed border-[var(--border-2)] py-16 text-center text-sm text-[var(--text-4)]">
            No archived tasks yet. Done tasks auto-archive after 30 days, or archive them manually.
          </div>
        ) : (
          <TaskList
            tasks={archivedTasks}
            showClient={false}
            onRowClick={setOpenTaskId}
            selectable
            selectedIds={selected}
            onToggleSelect={toggleSelect}
            onToggleAll={(checked) => setSelected(checked ? new Set(archivedTasks.map((t) => t.id)) : new Set())}
          />
        )
      ) : tasksLoading && view !== "gantt" ? (
        <SkeletonBlock />
      ) : view === "board" ? (
        <TaskBoard
          tasks={filtered}
          columns={boardColumns}
          showClient={false}
          onCardClick={setOpenTaskId}
          onScribeSourceClick={setScribeSourceTask}
        />
      ) : view === "list" ? (
        <TaskList
          tasks={filtered}
          showClient={false}
          onRowClick={setOpenTaskId}
          selectable
          selectedIds={selected}
          onToggleSelect={toggleSelect}
          onToggleAll={(checked) => setSelected(checked ? new Set(filtered.map((t) => t.id)) : new Set())}
          onToggleDone={(task) =>
            updateTask.mutate({ id: task.id, input: { status: task.status === "DONE" ? "TODO" : "DONE" } })
          }
        />
      ) : (
        <GanttChart
          blocks={byRelease ? releaseGanttBlocks : ganttBlocks}
          railLabel={byRelease ? "Releases" : "Categories"}
          controls={
            releases.length > 0 ? (
              <Segmented
                label="Group the timeline by"
                value={byRelease ? "releases" : "categories"}
                onChange={setGanttGroup}
                options={[
                  { value: "categories", label: "Categories" },
                  { value: "releases", label: "Releases" },
                ]}
              />
            ) : null
          }
          milestones={ganttMilestones}
          onBlockClick={(id) => {
            if (byRelease) {
              setManagingReleases(true);
              return;
            }
            const block = blocks.find((b) => b.id === id) ?? null;
            setBlockModal({ open: true, block });
          }}
          onMilestoneClick={(id) => {
            const milestone = milestones.find((m) => m.id === id) ?? null;
            setMilestoneModal({ open: true, milestone });
          }}
          emptyHint="No timeline yet — add a milestone or give a feature block start/end dates."
        />
      )}

      {/* Done is capped to the last 90 days by default (lean payload) — load the
          full history on demand. Board/list only; Gantt uses authoritative counts. */}
      {(view === "board" || view === "list") ? (
        <div className="mt-2 flex justify-center">
          <button
            type="button"
            onClick={() => setAllDone((v) => !v)}
            disabled={tasksLoading}
            className="text-[11px] text-[var(--text-4)] transition-colors hover:text-[var(--brand-700)] disabled:opacity-50"
          >
            {allDone
              ? "Showing all Done tasks · show last 90 days only"
              : "Done shows the last 90 days · load all"}
          </button>
        </div>
      ) : null}

      {/* Floating batch bar — fixed overlay, never shifts the list */}
      {(view === "list" || view === "archived") && selected.size > 0 ? (
        <TaskBatchBar
          selectedIds={[...selected]}
          blocks={blocks}
          mode={view === "archived" ? "archived" : "active"}
          clientId={clientId ?? undefined}
          onClear={() => setSelected(new Set())}
        />
      ) : null}

      {creatingTask ? (
        <TaskFormModal defaultClientId={clientId ?? undefined} lockClient onClose={() => setCreatingTask(false)} />
      ) : null}
      {importing && clientId ? (
        <TaskImportModal
          slug={slug}
          blocks={blocks}
          releases={releases}
          existingTitles={[...tasks, ...archivedTasks].map((t) => t.title)}
          existingTasks={[...tasks, ...archivedTasks].map((t) => ({ id: t.id, title: t.title }))}
          onClose={() => setImporting(false)}
          onDone={() => setImporting(false)}
        />
      ) : null}
      {pastingList && clientId ? (
        <PasteTaskListModal
          slug={slug}
          clientId={clientId}
          blocks={blocks}
          releases={releases}
          onClose={() => setPastingList(false)}
          onDone={() => setPastingList(false)}
        />
      ) : null}
      {pushingToSlack && clientId ? (
        <ProjectUpdateComposer
          clientId={clientId}
          clientName={client.name}
          blocks={blocks}
          tasks={tasks}
          onClose={() => setPushingToSlack(false)}
        />
      ) : null}
      {managingReleases && clientId ? (
        <ReleasesModal clientId={clientId} clientSlug={slug} onClose={() => setManagingReleases(false)} />
      ) : null}
      {managingColumns && clientId ? (
        <BoardColumnsModal clientId={clientId} columns={boardColumns} onClose={() => setManagingColumns(false)} />
      ) : null}
      {managingCategories && clientId ? (
        <CategoryManagerModal
          blocks={blocks}
          onClose={() => setManagingCategories(false)}
          onAdd={() => setBlockModal({ open: true, block: null })}
          onEdit={(block) => setBlockModal({ open: true, block })}
        />
      ) : null}
      {openTaskId ? <TaskDetailDrawer taskId={openTaskId} onClose={closeTaskDrawer} /> : null}
      {scribeSourceTask ? (
        <TaskScribeSourceModal
          slug={slug}
          task={scribeSourceTask}
          onClose={() => setScribeSourceTask(null)}
        />
      ) : null}
      {blockModal.open && clientId ? (
        <FeatureBlockFormModal
          block={blockModal.block}
          clientId={clientId}
          onClose={() => setBlockModal({ open: false, block: null })}
        />
      ) : null}
      {milestoneModal.open && clientId ? (
        <MilestoneFormModal
          milestone={milestoneModal.milestone}
          clientId={clientId}
          onClose={() => setMilestoneModal({ open: false, milestone: null })}
        />
      ) : null}
    </div>
  );
}

function CategoryManagerModal({
  blocks,
  onClose,
  onAdd,
  onEdit,
}: {
  blocks: FeatureBlockDTO[];
  onClose: () => void;
  onAdd: () => void;
  onEdit: (block: FeatureBlockDTO) => void;
}) {
  const del = useDeleteFeatureBlock();
  const toast = useToast();
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const sortedBlocks = [...blocks].sort((a, b) => a.orderKey - b.orderKey || a.name.localeCompare(b.name));

  async function handleDelete(block: FeatureBlockDTO) {
    try {
      await del.mutateAsync(block.id);
      setConfirmingId(null);
    } catch (e) {
      toast.error("Couldn't delete the category", e instanceof Error ? e.message : undefined);
    }
  }

  return (
    <div className="app-dialog-backdrop fixed inset-0 z-[70] flex items-center justify-center p-4" onClick={onClose}>
      <div
        className="app-dialog-panel flex max-h-[min(720px,calc(100dvh-32px))] w-full max-w-2xl flex-col overflow-hidden"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 border-b border-[var(--border-2)] px-6 py-4">
          <div className="min-w-0">
            <p className="widget-data-label">TASK CATEGORIES</p>
            <h3 className="mt-1 text-lg font-semibold tracking-[-0.02em] text-[var(--text-1)]">
              Manage categories
            </h3>
            <p className="mt-0.5 text-xs leading-5 text-[var(--text-4)]">
              Categories power the board filter, task labels, and dated Gantt bars. Deleting one keeps its tasks and moves them to No category.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="shrink-0 rounded-[6px] p-1 text-[var(--text-4)] transition hover:bg-[var(--surface-1)] hover:text-[var(--text-1)]"
          >
            <XMarkIcon className="h-5 w-5" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
          {sortedBlocks.length > 0 ? (
            <div className="overflow-hidden rounded-[10px] border border-[var(--border-2)]">
              {sortedBlocks.map((block, index) => {
                const isConfirming = confirmingId === block.id;
                return (
                  <div
                    key={block.id}
                    className={cn(
                      "flex flex-col gap-3 bg-white px-4 py-3 sm:flex-row sm:items-center sm:justify-between",
                      index > 0 && "border-t border-[var(--border-2)]",
                    )}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className={cn("h-2.5 w-2.5 shrink-0 rounded-full", categoryDotClass(block.color))} />
                        <p className="truncate text-sm font-semibold text-[var(--text-1)]">{block.name}</p>
                      </div>
                      <p className="mt-1 text-xs text-[var(--text-4)]">
                        {block.taskCount} {block.taskCount === 1 ? "task" : "tasks"}
                        {block.startDate && block.endDate
                          ? ` · ${formatDate(block.startDate)} - ${formatDate(block.endDate)}`
                          : " · Board only"}
                      </p>
                    </div>

                    {isConfirming ? (
                      <div className="flex shrink-0 items-center gap-2">
                        <span className="text-xs text-[var(--text-3)]">Delete?</span>
                        <Button
                          type="button"
                          variant="danger"
                          onClick={() => void handleDelete(block)}
                          loading={del.isPending}
                        >
                          Yes
                        </Button>
                        <Button type="button" variant="tertiary" onClick={() => setConfirmingId(null)}>
                          No
                        </Button>
                      </div>
                    ) : (
                      <div className="flex shrink-0 items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onEdit(block)}
                          className="inline-flex items-center gap-1.5 rounded-[6px] border border-[var(--border-2)] bg-white px-2.5 py-1.5 text-xs font-medium text-[var(--text-2)] transition hover:bg-[var(--surface-1)]"
                        >
                          <PencilSquareIcon className="h-3.5 w-3.5" />
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmingId(block.id)}
                          className="inline-flex items-center gap-1.5 rounded-[6px] border border-rose-200 bg-white px-2.5 py-1.5 text-xs font-medium text-rose-600 transition hover:bg-rose-50"
                        >
                          <TrashIcon className="h-3.5 w-3.5" />
                          Delete
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="rounded-[10px] border border-dashed border-[var(--border-2)] px-5 py-8 text-center">
              <p className="text-sm font-semibold text-[var(--text-1)]">No categories yet</p>
              <p className="mt-1 text-xs text-[var(--text-4)]">
                Add categories to group tasks and filter the board.
              </p>
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-3 border-t border-[var(--border-2)] px-6 py-4">
          <Button type="button" variant="secondary" onClick={onClose}>
            Done
          </Button>
          <Button type="button" variant="primary" leadingIcon={<PlusIcon className="h-4 w-4" />} onClick={onAdd}>
            Add category
          </Button>
        </div>
      </div>
    </div>
  );
}

function categoryDotClass(color: string | null | undefined) {
  switch (color) {
    case "violet":
      return "bg-violet-500";
    case "emerald":
      return "bg-emerald-500";
    case "amber":
      return "bg-amber-500";
    case "rose":
      return "bg-rose-500";
    case "slate":
      return "bg-slate-500";
    case "blue":
    default:
      return "bg-blue-500";
  }
}

function scribeSourceFileUrl(meeting: Pick<ScribeMeeting, "conferenceRecordName"> | null | undefined): string | null {
  const id = meeting?.conferenceRecordName?.trim();
  if (!id || id.includes("/")) return null;
  return `https://docs.google.com/document/d/${encodeURIComponent(id)}/edit`;
}

function TaskScribeSourceModal({
  slug,
  task,
  onClose,
}: {
  slug: string;
  task: TaskDTO;
  onClose: () => void;
}) {
  const source = task.scribeSource;
  const { data, isPending } = useQuery({
    queryKey: ["client-meeting", slug, source?.meetingId ?? ""],
    queryFn: () => getClientMeeting(slug, source!.meetingId),
    enabled: Boolean(source?.meetingId),
    staleTime: 60_000,
  });
  const meeting = data?.meeting ?? null;
  const decisions = Array.isArray(meeting?.decisions) ? meeting.decisions : [];
  const sourceFileUrl = scribeSourceFileUrl(meeting);

  if (!source) return null;

  return (
    <div className="app-dialog-backdrop fixed inset-0 z-50 flex items-center justify-center p-4" onClick={onClose}>
      <div
        className="app-dialog-panel flex h-[720px] max-h-[calc(100dvh-32px)] w-full max-w-[980px] flex-col overflow-hidden"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 border-b border-[var(--border-1)] px-6 py-4">
          <div className="min-w-0">
            <span
              className="inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--brand-700)]"
              style={{ fontFamily: "var(--font-mono)" }}
            >
              <VideoCameraIcon className="h-3 w-3" />
              Scribe source
            </span>
            <h3 className="mt-1.5 text-xl leading-tight text-[var(--text-1)]" style={{ fontFamily: "var(--font-display)" }}>
              {source.meetingTitle}
            </h3>
            {source.meetingStartedAt ? (
              <p className="mt-1 text-xs text-[var(--text-3)]" style={{ fontFamily: "var(--font-mono)" }}>
                {formatDate(source.meetingStartedAt)}
              </p>
            ) : null}
            {sourceFileUrl ? (
              <a
                href={sourceFileUrl}
                target="_blank"
                rel="noreferrer"
                className="mt-2 inline-flex items-center gap-1.5 text-xs font-medium text-[var(--brand-700)] transition hover:underline"
              >
                Source file
                <ArrowTopRightOnSquareIcon className="h-3 w-3" />
              </a>
            ) : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="shrink-0 rounded-[4px] p-1 text-[var(--text-4)] transition-colors hover:bg-[var(--surface-1)] hover:text-[var(--text-1)]"
            title="Close"
          >
            <XMarkIcon className="h-4 w-4" />
          </button>
        </div>

        <div className="grid min-h-0 flex-1 md:grid-cols-[320px_minmax(0,1fr)]">
          <aside className="min-h-0 overflow-y-auto border-b border-[var(--border-1)] px-6 py-5 md:border-b-0 md:border-r">
            <div className="space-y-5">
              <section>
                <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--text-3)]" style={{ fontFamily: "var(--font-mono)" }}>
                  {source.kind === "ACTION_ITEM" ? "Generated task" : "Manual task"}
                </p>
                <p className="mt-2 text-sm font-semibold text-[var(--text-1)]">{task.title}</p>
                {task.createdBy ? (
                  <p className="mt-1 text-xs text-[var(--text-3)]">Created by {task.createdBy.name}</p>
                ) : null}
              </section>

              <section className="rounded-[8px] border border-[var(--border-1)] bg-[var(--surface-1)] px-4 py-3">
                <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--text-3)]" style={{ fontFamily: "var(--font-mono)" }}>
                  {source.kind === "ACTION_ITEM" ? "Action item" : "Meeting reference"}
                </p>
                <p className="mt-2 text-sm font-semibold text-[var(--text-1)]">
                  {source.actionTitle || source.meetingTitle}
                </p>
                <p className="mt-1 text-sm leading-6 text-[var(--text-2)]">
                  {source.actionText || "Created manually from this meeting note."}
                </p>
              </section>
            </div>
          </aside>

          <div className="min-h-0 overflow-y-auto px-6 py-5">
            {isPending ? (
              <p className="widget-data-label animate-pulse py-4 text-center">Loading Scribe note...</p>
            ) : (
              <div className="space-y-6">
                <section>
                  <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--text-3)]" style={{ fontFamily: "var(--font-mono)" }}>
                    Notes
                  </p>
                  <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-[var(--text-1)]">
                    {meeting?.summary || "No summary captured."}
                  </p>
                </section>

                {decisions.length > 0 ? (
                  <section>
                    <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--text-3)]" style={{ fontFamily: "var(--font-mono)" }}>
                      Decisions
                    </p>
                    <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm text-[var(--text-2)]">
                      {decisions.map((decision, index) => (
                        <li key={`${decision}-${index}`}>{decision}</li>
                      ))}
                    </ul>
                  </section>
                ) : null}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function ViewTab({
  active,
  borderLeft,
  icon,
  onClick,
  children,
}: {
  active: boolean;
  borderLeft?: boolean;
  icon: React.ReactNode;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex items-center gap-1.5 px-3 py-2 text-xs font-medium transition",
        borderLeft && "border-l border-[var(--border-2)]",
        active ? "bg-[var(--surface-brand)] text-[var(--brand-800)]" : "bg-white text-[var(--text-3)] hover:bg-[var(--surface-1)]",
      )}
    >
      {icon}
      {children}
    </button>
  );
}

function TimelineShareControl({ slug }: { slug: string }) {
  const { canShareClientTimeline } = usePermissions();
  const { data: share } = useTimelineShare(slug);
  const setShare = useSetTimelineShare(slug);
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  // On the business's own domain once verified (§423).
  const publicLink = usePublicLink();
  const fullUrl = share?.token && share.url ? publicLink("timeline", share.token) : "";
  const enabled = share?.enabled ?? false;

  // High-risk (public link) — hidden unless the role holds clients.shareTimeline.
  if (!canShareClientTimeline) return null;

  return (
    <div className="relative">
      <Button
        type="button"
        variant="secondary"
        leadingIcon={<ShareIcon className="h-4 w-4" />}
        onClick={() => setOpen((o) => !o)}
      >
        Share
        {enabled ? <span className="ml-1.5 inline-block h-1.5 w-1.5 rounded-full bg-emerald-500" /> : null}
      </Button>
      {open ? (
        <div className="absolute right-0 top-[calc(100%+8px)] z-50 w-80 rounded-[10px] border border-[var(--border-2)] bg-white p-4 shadow-[0_4px_12px_rgba(0,0,0,0.08)]">
          <p className="text-sm font-semibold text-[var(--text-1)]">Public timeline</p>
          <p className="mt-0.5 text-xs text-[var(--text-4)]">
            A read-only Gantt for the client: categories, task names, who&apos;s on each,
            acceptance criteria and progress. No internal notes.
          </p>
          <label className="mt-3 flex cursor-pointer items-center justify-between gap-2 rounded-[8px] border border-[var(--border-2)] px-3 py-2">
            <span className="text-sm font-medium text-[var(--text-2)]">
              {enabled ? "Link is live" : "Sharing off"}
            </span>
            <input
              type="checkbox"
              checked={enabled}
              disabled={setShare.isPending}
              onChange={(e) => setShare.mutate(e.target.checked)}
            />
          </label>
          {enabled && fullUrl ? (
            <div className="mt-2 flex items-center gap-2 rounded-[8px] border border-[var(--border-2)] bg-[var(--surface-1)] px-2.5 py-1.5">
              <span className="min-w-0 flex-1 truncate text-[11px] text-[var(--text-3)]" style={{ fontFamily: "var(--font-mono)" }}>
                {fullUrl}
              </span>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(fullUrl);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                }}
                className="inline-flex shrink-0 items-center gap-1 rounded-[6px] border border-[var(--border-2)] bg-white px-2 py-1 text-[11px] font-medium text-[var(--text-2)] hover:bg-[var(--surface-1)]"
              >
                {copied ? <CheckIcon className="h-3 w-3 text-emerald-600" /> : <ClipboardDocumentIcon className="h-3 w-3" />}
                {copied ? "Copied" : "Copy"}
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** Download the tasks in view as a CSV the import dialog reads back (with Task IDs). */
function downloadTasksCsv(slug: string, tasks: TaskDTO[]) {
  const blob = new Blob(["\uFEFF" + tasksToCsv(tasks)], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${slug}-tasks-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}
