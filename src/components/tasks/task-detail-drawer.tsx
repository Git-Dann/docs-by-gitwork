"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowTopRightOnSquareIcon,
  PencilIcon,
  TrashIcon,
  XMarkIcon,
  UserGroupIcon,
  FlagIcon,
  TagIcon,
  RocketLaunchIcon,
  CalendarDaysIcon,
  UserIcon,
  ClockIcon,
  ClipboardDocumentIcon,
  CheckIcon,
  VideoCameraIcon,
  ChevronDownIcon,
  ArchiveBoxArrowDownIcon,
  ArchiveBoxXMarkIcon,
  BookmarkIcon,
  DocumentDuplicateIcon,
  NoSymbolIcon,
} from "@heroicons/react/24/outline";
import { useQuery } from "@tanstack/react-query";
import { Listbox, ListboxButton, ListboxOption, ListboxOptions } from "@headlessui/react";
import { menuItem, menuPanel } from "@/components/ui/menu-styles";
import { DraftButton, DraftOutcome, useFieldDraft } from "@/components/dispatch/draft-with-dispatch";
import { useDraftReadiness } from "@/hooks/use-dispatch";
import type { DraftField } from "@/lib/dispatch/draft";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/motion/spinner";
import { AskDispatchAboutTask } from "@/components/dispatch/ask-dispatch";
import { Markdown } from "@/lib/markdown";
import { cn, formatDate, taskRef } from "@/lib/format";
import {
  useTask,
  useUpdateTask,
  useDeleteTask,
  useAddTaskComment,
  useCreateTask,
  useCardLinks,
} from "@/hooks/use-tasks";
import { TASK_PRIORITY_LABELS, TASK_STATUSES, TASK_STATUS_LABELS, type TaskDTO, type TaskDetailDTO, type TaskStatus } from "@/types/tasks";
import { TaskAvatar, AssigneeStack } from "@/components/tasks/task-avatar";
import { TaskPriorityDot, TaskLabelBadge } from "@/components/tasks/task-badges";
import { TaskFormModal } from "@/components/tasks/task-form";
import { TaskAttachments } from "@/components/tasks/task-attachments";
import { MentionInput, MentionText, type MentionCandidate } from "@/components/tasks/mention-input";
import { useBackstageTeam } from "@/hooks/use-backstage";
import { useAccount } from "@/hooks/use-account";
import { getClientMeeting, type ScribeMeeting } from "@/lib/api";
import { releaseLabel, shownVersion } from "@/lib/tasks/releases";
import { CardPicker, CardProgressChip, ItemTypeChip, TierChip } from "@/components/tasks/product-card-parts";
import { ClientFeedbackSection } from "@/components/tasks/client-feedback-section";
import { isProductCard } from "@/lib/tasks/product-cards";
import { CardToolRow } from "@/components/integrations/card-tool-row";
import Link from "next/link";

const ADMIN_ROLES = new Set(["ADMIN", "SUPER_ADMIN"]);

const MONO = { fontFamily: "var(--font-mono)" } as const;

/** The small outlined buttons in the drawer's action row (flag, block, copy). */
const TOOL_BUTTON =
  "inline-flex items-center gap-1.5 rounded-[6px] border border-[var(--border-2)] bg-[var(--surface-0)] px-2.5 py-1 text-xs font-medium text-[var(--text-3)] transition hover:bg-[var(--surface-1)] hover:text-[var(--text-1)] disabled:opacity-60";

const STATUS_DOT: Record<TaskStatus, string> = {
  BACKLOG: "bg-[var(--text-4)]",
  TODO: "bg-sky-500",
  DOING: "bg-amber-500",
  IN_REVIEW: "bg-blue-500",
  UI_DONE: "bg-teal-500",
  DONE: "bg-emerald-500",
};

// Active status chip takes the status colour; inactive stays quiet.
const STATUS_ACTIVE: Record<TaskStatus, string> = {
  BACKLOG: "border-[var(--border-1)] bg-[var(--surface-2)] text-[var(--text-2)]",
  TODO: "border-sky-300 bg-sky-50 text-sky-700",
  DOING: "border-amber-300 bg-amber-50 text-amber-700",
  IN_REVIEW: "border-blue-300 bg-blue-50 text-blue-700",
  UI_DONE: "border-teal-300 bg-teal-50 text-teal-700",
  DONE: "border-emerald-300 bg-emerald-50 text-emerald-700",
};

/** One property in the compact grid: a small mono label over its value. */
function Prop({ icon, label, children, wide }: { icon: React.ReactNode; label: string; children: React.ReactNode; wide?: boolean }) {
  return (
    <div className={cn("min-w-0", wide ? "col-span-2" : "")}>
      <p
        className="mb-1 inline-flex items-center gap-1 text-[10px] font-medium uppercase tracking-[0.8px] text-[var(--text-4)]"
        style={MONO}
      >
        {icon}
        {label}
      </p>
      <div className="flex min-h-[22px] min-w-0 items-center text-sm text-[var(--text-2)]">{children}</div>
    </div>
  );
}

/** A section's label, with an optional action on the right. */
function SectionHead({ label, children }: { label: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="mb-2 flex min-h-[24px] items-center justify-between gap-2">
      <p className="app-eyebrow">{label}</p>
      {children ? <div className="flex shrink-0 items-center gap-1">{children}</div> : null}
    </div>
  );
}

/** Status as one compact menu, rather than six chips across two lines. */
function StatusPicker({ status, pending, disabled, onChange }: { status: TaskStatus; pending?: TaskStatus; disabled?: boolean; onChange: (s: TaskStatus) => void }) {
  return (
    <Listbox value={status} onChange={onChange} disabled={disabled}>
      <ListboxButton
        aria-label="Status"
        className={cn(
          "inline-flex items-center gap-1.5 rounded-[6px] border px-2.5 py-1 text-xs font-medium transition disabled:opacity-60",
          STATUS_ACTIVE[status],
        )}
      >
        {pending ? <Spinner size="xs" /> : <span className={cn("h-1.5 w-1.5 rounded-full", STATUS_DOT[status])} />}
        {TASK_STATUS_LABELS[status]}
        <ChevronDownIcon className="h-3 w-3 opacity-70" />
      </ListboxButton>
      <ListboxOptions anchor={{ to: "bottom start", gap: 4 }} className={cn(menuPanel, "z-[80] w-44")}>
        {TASK_STATUSES.map((s) => (
          <ListboxOption key={s} value={s} className={cn(menuItem, "gap-2")}>
            <span className={cn("h-1.5 w-1.5 rounded-full", STATUS_DOT[s])} />
            <span className="flex-1">{TASK_STATUS_LABELS[s]}</span>
            {s === status ? <CheckIcon className="h-3.5 w-3.5 text-[var(--brand-700)]" /> : null}
          </ListboxOption>
        ))}
      </ListboxOptions>
    </Listbox>
  );
}

/**
 * Description or acceptance criteria: the text, or an empty state that offers to write it, plus
 * "Draft with Dispatch" (src/components/dispatch/draft-with-dispatch.tsx). A draft is only saved
 * when the person presses Save.
 */
function TextFieldSection({
  task,
  field,
  label,
  emptyText,
  onEdit,
  readiness,
}: {
  task: TaskDetailDTO;
  field: DraftField;
  label: string;
  emptyText: string;
  onEdit: () => void;
  readiness: { ready: boolean; from: string[] };
}) {
  const value = task[field];
  const update = useUpdateTask();
  const draft = useFieldDraft(() => ({ field, taskId: task.id, hint: value }));
  const busy = draft.pending || Boolean(draft.outcome);

  return (
    <section>
      <SectionHead label={label}>
        <DraftButton
          state={draft}
          text={value}
          // The other field, properly written, is enough to draft this one from.
          ready={readiness.ready || (task[field === "description" ? "acceptanceCriteria" : "description"] ?? "").trim().length >= 40}
          from={readiness.from}
        />
        {value ? (
          <button type="button" onClick={onEdit} className="rounded-[6px] px-1.5 py-0.5 text-xs font-medium text-[var(--text-4)] transition hover:bg-[var(--surface-1)] hover:text-[var(--text-2)]">
            Edit
          </button>
        ) : null}
      </SectionHead>
      {value ? (
        <div className="text-[var(--text-1)]">
          <Markdown compact>{value}</Markdown>
        </div>
      ) : !busy ? (
        <button
          type="button"
          onClick={onEdit}
          className="w-full rounded-[8px] border border-dashed border-[var(--border-1)] px-3 py-2.5 text-left text-sm text-[var(--text-4)] transition hover:border-[var(--brand-300)] hover:text-[var(--text-2)]"
        >
          {emptyText}
        </button>
      ) : null}
      <DraftOutcome
        state={draft}
        useLabel={value ? "Replace with this" : "Save to task"}
        saving={update.isPending}
        onUse={async (text) => {
          await update.mutateAsync({ id: task.id, input: { [field]: text } });
        }}
      />
    </section>
  );
}

/** The task as Markdown, to paste into a PR, a ticket or an AI coding tool. */
function taskAsMarkdown(task: TaskDetailDTO): string {
  const lines = [`# ${task.title}`, "", `${task.client.name} · ${taskRef(task.id)} · ${TASK_STATUS_LABELS[task.status]}`];
  if (task.productCard) lines.push(`Delivers: ${task.productCard.title}`);
  if (task.description) lines.push("", "## Description", "", task.description.trim());
  if (task.acceptanceCriteria) lines.push("", "## Acceptance criteria", "", task.acceptanceCriteria.trim());
  if (task.blockedReason) lines.push("", "## Blocked on the client", "", task.blockedReason.trim());
  if (task.subtasks.length) {
    lines.push("", "## Subtasks", "", ...task.subtasks.map((s) => `- [${s.status === "DONE" ? "x" : " "}] ${s.title}`));
  }
  return lines.join("\n");
}

/**
 * Flag for follow-up (team-visible): who flagged it, when, and why. Anyone who can open the task
 * can flag or clear it; it annotates the task without changing its work.
 */
function FollowUpRow({ task }: { task: TaskDTO }) {
  const update = useUpdateTask();
  const [editing, setEditing] = useState(false);
  const [note, setNote] = useState(task.flag?.note ?? "");

  async function save(next: { note: string } | null) {
    await update.mutateAsync({ id: task.id, input: { flag: next } });
    setEditing(false);
  }

  if (editing) {
    return (
      <div className="flex w-full flex-wrap items-center gap-2 rounded-[10px] border border-amber-200 bg-amber-50/50 p-2">
        <input
          autoFocus
          value={note}
          maxLength={500}
          onChange={(e) => setNote(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void save({ note });
            if (e.key === "Escape") {
              // §430: cancel the note only; don't let it reach the drawer's Escape-to-close.
              e.preventDefault();
              e.stopPropagation();
              setEditing(false);
            }
          }}
          placeholder="Why? (optional)"
          aria-label="Follow-up note"
          className="app-input min-w-0 flex-1 text-[16px] sm:text-sm"
        />
        <Button type="button" variant="primary" size="sm" loading={update.isPending} onClick={() => void save({ note })}>
          {task.flag ? "Save" : "Flag"}
        </Button>
        <Button type="button" variant="tertiary" size="sm" onClick={() => setEditing(false)}>
          Cancel
        </Button>
      </div>
    );
  }

  if (!task.flag) {
    return (
      <button type="button" onClick={() => setEditing(true)} className={TOOL_BUTTON}>
        <BookmarkIcon className="h-3.5 w-3.5" />
        Flag for follow-up
      </button>
    );
  }

  return (
    <div className="flex w-full min-w-0 flex-wrap items-center gap-x-2 gap-y-1 rounded-[10px] border border-amber-200 bg-amber-50/50 px-3 py-2">
      <BookmarkIcon className="h-3.5 w-3.5 shrink-0 text-amber-700" />
      <span className="inline-flex items-center rounded-[4px] bg-amber-100 px-1.5 py-0.5 text-[11px] font-semibold text-amber-800">
        Flagged
      </span>
      <span className="min-w-0 text-xs text-[var(--text-3)]">
        {task.flag.by ? `${task.flag.by.name}, ` : ""}
        {formatDate(task.flag.at)}
        {task.flag.note ? ` · ${task.flag.note}` : ""}
      </span>
      <span className="ml-auto inline-flex gap-2">
        <button type="button" onClick={() => setEditing(true)} className="text-xs font-medium text-[var(--text-4)] hover:text-[var(--text-2)]">
          Edit note
        </button>
        <button
          type="button"
          disabled={update.isPending}
          onClick={() => void save(null)}
          className="inline-flex items-center gap-1 text-xs font-medium text-[var(--text-4)] hover:text-[var(--text-2)] disabled:opacity-50"
        >
          {update.isPending ? <Spinner size="xs" /> : null}
          Clear
        </button>
      </span>
    </div>
  );
}

function scribeSourceFileUrl(meeting: Pick<ScribeMeeting, "conferenceRecordName"> | null | undefined): string | null {
  const id = meeting?.conferenceRecordName?.trim();
  if (!id || id.includes("/")) return null;
  return `https://docs.google.com/document/d/${encodeURIComponent(id)}/edit`;
}

// Blocked flag — dev sets the "what we need from you" ask (surfaced in the client wiki's
// Requests page). When the client replies from there, the response shows here for the dev
// to read before clearing the block. Any task can be blocked in any status.
function BlockedSection({ task }: { task: TaskDetailDTO }) {
  const update = useUpdateTask();
  const isBlocked = Boolean(task.blockedReason);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(task.blockedReason ?? "");

  async function save() {
    const reason = draft.trim();
    if (!reason) return;
    await update.mutateAsync({ id: task.id, input: { blockedReason: reason } });
    setEditing(false);
  }
  async function clearBlock() {
    await update.mutateAsync({ id: task.id, input: { blockedReason: null } });
    setDraft("");
    setEditing(false);
  }

  if (editing) {
    return (
      <div className="w-full rounded-[10px] border border-red-200 bg-red-50/60 p-3">
        <p className="app-eyebrow mb-2 text-red-700">What do we need from the client?</p>
        <textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          rows={3}
          className="app-input w-full resize-y text-sm"
          placeholder="e.g. Need final logo assets + sign-off on the checkout copy before we can integrate."
          autoFocus
        />
        <p className="mt-1.5 text-[11px] text-[var(--text-4)]">
          This shows in the client&rsquo;s wiki under Requests → Action needed.
        </p>
        <div className="mt-2 flex items-center gap-2">
          <Button type="button" variant="primary" size="sm" onClick={() => void save()} loading={update.isPending} disabled={!draft.trim()}>
            {isBlocked ? "Update block" : "Mark blocked"}
          </Button>
          <Button type="button" variant="secondary" size="sm" onClick={() => { setDraft(task.blockedReason ?? ""); setEditing(false); }}>
            Cancel
          </Button>
        </div>
      </div>
    );
  }

  if (!isBlocked) {
    return (
      <button
        type="button"
        onClick={() => { setDraft(""); setEditing(true); }}
        className={cn(TOOL_BUTTON, "hover:border-red-300 hover:text-red-700")}
      >
        <NoSymbolIcon className="h-3.5 w-3.5" />
        Mark blocked (needs client)
      </button>
    );
  }

  return (
    <div className="w-full rounded-[10px] border border-red-200 bg-red-50/60 p-3">
      <div className="flex items-center justify-between">
        <p className="app-eyebrow text-red-700">Blocked — needs client</p>
        {task.blockedResponseAt ? (
          <span className="rounded-[4px] border border-teal-300 bg-teal-50 px-1.5 py-0.5 text-[10px] font-semibold text-teal-700">
            CLIENT REPLIED
          </span>
        ) : (
          <span className="text-[10px] text-red-700/70">Awaiting client</span>
        )}
      </div>
      <p className="mt-1.5 whitespace-pre-wrap text-sm text-[var(--text-2)]">{task.blockedReason}</p>
      {task.blockedResponse ? (
        <div className="mt-2 rounded-[8px] border border-teal-200 bg-white p-2.5">
          <p className="app-eyebrow mb-1 text-teal-700">Client responded{task.blockedResponseAt ? ` · ${formatDate(task.blockedResponseAt)}` : ""}</p>
          <p className="whitespace-pre-wrap text-sm text-[var(--text-2)]">{task.blockedResponse}</p>
        </div>
      ) : null}
      <div className="mt-2 flex items-center gap-2">
        <Button type="button" variant="primary" size="sm" onClick={() => void clearBlock()} loading={update.isPending}>
          Clear block
        </Button>
        <Button type="button" variant="secondary" size="sm" onClick={() => { setDraft(task.blockedReason ?? ""); setEditing(true); }}>
          Edit ask
        </Button>
      </div>
    </div>
  );
}

function ScribeSourcePanel({ task }: { task: TaskDetailDTO }) {
  const source = task.scribeSource;
  const [open, setOpen] = useState(false);
  const { data, isPending } = useQuery({
    queryKey: ["client-meeting", task.client.slug, source?.meetingId ?? ""],
    queryFn: () => getClientMeeting(task.client.slug, source!.meetingId),
    enabled: Boolean(source?.meetingId),
    staleTime: 60_000,
  });
  if (!source) return null;

  const meeting = data?.meeting ?? null;
  const sourceFileUrl = scribeSourceFileUrl(meeting);
  const decisions = Array.isArray(meeting?.decisions) ? meeting.decisions : [];

  return (
    <div className="overflow-hidden rounded-[10px] border border-[var(--brand-200)] bg-[var(--surface-brand)]">
      <div className="flex items-start justify-between gap-3 border-b border-[rgba(0,0,0,0.06)] px-3 py-3">
        <div className="min-w-0">
          <p
            className="inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--brand-700)]"
            style={MONO}
          >
            <VideoCameraIcon className="h-3.5 w-3.5" />
            Scribe source
          </p>
          <p className="mt-1 truncate text-sm font-semibold text-[var(--text-1)]">{source.meetingTitle}</p>
          <p className="mt-0.5 text-[11px] text-[var(--text-4)]" style={MONO}>
            {source.meetingStartedAt ? formatDate(source.meetingStartedAt) : "Meeting date unavailable"} ·{" "}
            {source.kind === "ACTION_ITEM" ? "Generated from action item" : "Manual task from note"}
          </p>
        </div>
        {sourceFileUrl ? (
          <a
            href={sourceFileUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex shrink-0 items-center gap-1 rounded-[6px] border border-[var(--brand-200)] bg-white px-2 py-1 text-[11px] font-medium text-[var(--brand-700)] transition hover:bg-[var(--surface-1)]"
          >
            Source file
            <ArrowTopRightOnSquareIcon className="h-3 w-3" />
          </a>
        ) : null}
      </div>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={`scribe-source-detail-${task.id}`}
        onClick={() => setOpen((value) => !value)}
        className="flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left transition hover:bg-white/45"
      >
        <span className="text-[10px] font-semibold uppercase tracking-[0.1em] text-[var(--text-4)]" style={MONO}>
          Source detail
        </span>
        <span className="inline-flex items-center gap-1 text-[10px] font-medium uppercase tracking-[0.08em] text-[var(--brand-700)]">
          {open ? "Hide" : "Reveal"}
          <ChevronDownIcon className={cn("h-3.5 w-3.5 transition-transform", open ? "rotate-180" : "")} />
        </span>
      </button>
      {open ? (
        <div id={`scribe-source-detail-${task.id}`} className="space-y-3 border-t border-[rgba(0,0,0,0.06)] px-3 py-3">
          <div>
            <p className="text-sm font-medium text-[var(--text-1)]">
              {source.actionTitle || (source.kind === "ACTION_ITEM" ? task.title : "Manual task")}
            </p>
            <p className="mt-1 whitespace-pre-wrap text-sm leading-6 text-[var(--text-2)]">
              {source.actionText || "Created manually from this Scribe meeting note."}
            </p>
          </div>
          {isPending ? (
            <p className="widget-data-label animate-pulse">Loading full note...</p>
          ) : decisions.length > 0 ? (
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-[0.1em] text-[var(--text-4)]" style={MONO}>
                Decisions from note
              </p>
              <ul className="mt-1 list-disc space-y-1 pl-5 text-sm leading-5 text-[var(--text-2)]">
                {decisions.slice(0, 3).map((decision, index) => (
                  <li key={`${decision}-${index}`}>{decision}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/**
 * On a product card: the dev tasks that deliver it (CLAUDE.md §124). Linking never moves a dev
 * task. It stays on the board, assigned as it was; it just points at this card. Read from the
 * server (useCardLinks), not the board's cached list: that list leaves out archived and old done
 * tasks, which are most of a delivered card's history.
 */
function DevTasksSection({ card }: { card: TaskDetailDTO }) {
  const links = useCardLinks(card.id);
  const update = useUpdateTask();
  const [linking, setLinking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const linked = links.data?.linked ?? [];
  // Live dev tasks on this client with no card yet.
  const candidates = links.data?.candidates ?? [];

  async function setLink(taskId: string, productCardId: string | null) {
    setError(null);
    try {
      await update.mutateAsync({ id: taskId, input: { productCardId } });
      setLinking(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't change the link");
    }
  }

  return (
    <div>
      <div className="mb-2 flex items-center justify-between gap-2">
        <p className="app-eyebrow flex items-center gap-2">
          Dev tasks <CardProgressChip progress={card.cardProgress} />
        </p>
        <button type="button" className="text-xs font-medium text-[var(--brand-600)] hover:underline" onClick={() => setLinking((v) => !v)}>
          {linking ? "Cancel" : "Link a task"}
        </button>
      </div>
      {linking ? (
        <div className="mb-2">
          <TaskLinkPicker tasks={candidates} onPick={(id) => void setLink(id, card.id)} />
          <p className="mt-1 text-[11px] text-[var(--text-4)]">
            The task stays where it is on the board; it just counts towards this card.
          </p>
        </div>
      ) : null}
      {error ? <p className="mb-2 text-xs text-red-700">{error}</p> : null}
      <div className="space-y-1.5">
        {linked.map((t) => (
          <div key={t.id} className="group flex items-center gap-2 rounded-[8px] border border-[var(--border-2)] bg-[var(--surface-0)] px-3 py-2">
            <span
              className={cn("min-w-0 flex-1 truncate text-sm", t.status === "DONE" ? "text-[var(--text-4)] line-through" : "text-[var(--text-1)]")}
              title={t.title}
            >
              {t.title}
            </span>
            <span className="shrink-0 text-[10px] uppercase tracking-[0.06em] text-[var(--text-4)]" style={MONO}>
              {TASK_STATUS_LABELS[t.status]}
            </span>
            <AssigneeStack users={t.assignees} size={18} />
            <button
              type="button"
              onClick={() => void setLink(t.id, null)}
              aria-label={`Unlink ${t.title}`}
              title="Unlink"
              className="shrink-0 rounded-[5px] p-1 text-[var(--text-4)] opacity-0 transition hover:bg-[var(--surface-1)] hover:text-[var(--text-2)] focus:opacity-100 group-hover:opacity-100"
            >
              <XMarkIcon className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
        {linked.length === 0 ? (
          <p className="text-xs text-[var(--text-4)]">No dev tasks linked yet. Link the work that delivers this card.</p>
        ) : null}
      </div>
    </div>
  );
}

/** Pick a dev task to link to a card. Same anchored combobox as the card picker, over tasks. */
function TaskLinkPicker({ tasks, onPick }: { tasks: TaskDTO[]; onPick: (taskId: string) => void }) {
  return (
    <CardPicker
      cards={tasks}
      value=""
      onChange={(id) => id && onPick(id)}
      label="Link a dev task"
      placeholder="Search this client's tasks"
      emptyText="No unlinked dev tasks on this client."
    />
  );
}

export function TaskDetailDrawer({ taskId, onClose }: { taskId: string; onClose: () => void }) {
  const { data: task, isPending, isError } = useTask(taskId);
  const update = useUpdateTask();
  const del = useDeleteTask();
  const addComment = useAddTaskComment();
  const createSub = useCreateTask();
  const team = useBackstageTeam();
  const account = useAccount();
  const selfId = account.data?.id ?? null;

  // Who can be @mentioned on this task: the client's assigned devs + all admins (so a
  // mention always resolves to someone who can actually open the client's board).
  const mentionCandidates: MentionCandidate[] = useMemo(() => {
    const members = team.data ?? [];
    const clientId = task?.client.id;
    return members
      .filter((m) => ADMIN_ROLES.has(m.role) || (clientId ? m.assignedClientIds.includes(clientId) : false))
      .map((m) => ({ id: m.id, name: m.name || m.email, email: m.email }));
  }, [team.data, task?.client.id]);

  const [editing, setEditing] = useState(false);
  const [editingSubtask, setEditingSubtask] = useState<TaskDTO | null>(null);
  const [note, setNote] = useState("");
  const [subtaskTitle, setSubtaskTitle] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [copied, setCopied] = useState<"ref" | "md" | null>(null);
  // Whether Dispatch has anything to draft from (no AI). Until it says yes, no draft buttons.
  const readinessQuery = useDraftReadiness({ taskId }, true);
  const readiness = readinessQuery.data ?? { ready: false, from: [] };

  // Make the drawer a true modal: lock background scroll so the page behind can't
  // be scrolled/navigated, and close on Escape — but only when no layered form
  // modal is open (that modal owns its own Escape).
  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    function onKey(e: KeyboardEvent) {
      // §430: an Escape something inside already handled (an @-list, an inline note) isn't ours.
      if (e.key === "Escape" && !e.defaultPrevented && !editing && !editingSubtask) onClose();
    }
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener("keydown", onKey);
    };
  }, [editing, editingSubtask, onClose]);

  async function copy(kind: "ref" | "md", text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(kind);
      setTimeout(() => setCopied(null), 1500);
    } catch {
      /* clipboard blocked — no-op */
    }
  }
  const copyRef = () => task && copy("ref", taskRef(task.id));
  const copyMarkdown = () => task && copy("md", taskAsMarkdown(task));

  // Optional fields with nothing in them: one quiet line instead of a row of dashes each.
  const unsetFields = task
    ? [
        !task.featureBlock ? "category" : null,
        !task.release ? "release" : null,
        !task.label ? "label" : null,
      ].filter((f): f is string => Boolean(f))
    : [];

  // §430: synchronous in-flight guards, so a second Enter / Cmd+Enter before the first request
  // lands can't post the subtask or the note twice (isPending lags a render).
  const addingSubtaskRef = useRef(false);
  const submittingNoteRef = useRef(false);

  async function addSubtask() {
    if (!subtaskTitle.trim() || !task || addingSubtaskRef.current) return;
    addingSubtaskRef.current = true;
    try {
      await createSub.mutateAsync({
        clientId: task.client.id,
        title: subtaskTitle.trim(),
        parentId: task.id,
        featureBlockId: task.featureBlock?.id ?? null,
        releaseId: task.release?.id ?? null,
      });
      setSubtaskTitle("");
    } finally {
      addingSubtaskRef.current = false;
    }
  }

  // Which save is in flight, so the control that started it shows a spinner (the dev team's
  // "buttons look stuck" report): the status chip clicked, the subtask ticked, or Archive.
  const pending = update.isPending ? update.variables : undefined;
  const pendingStatus = pending && task && pending.id === task.id ? pending.input.status : undefined;
  const pendingArchive = Boolean(pending && task && pending.id === task.id && pending.input.archived !== undefined);
  const pendingSubtaskId = pending && task && pending.id !== task.id ? pending.id : undefined;

  async function toggleSubtask(subId: string, done: boolean) {
    await update.mutateAsync({ id: subId, input: { status: done ? "DONE" : "TODO" } });
  }

  async function changeStatus(status: TaskStatus) {
    if (!task) return;
    await update.mutateAsync({ id: task.id, input: { status } });
  }

  async function submitNote() {
    if (!note.trim() || !task || submittingNoteRef.current) return;
    submittingNoteRef.current = true;
    try {
      await addComment.mutateAsync({ id: task.id, body: note.trim() });
      setNote("");
    } finally {
      submittingNoteRef.current = false;
    }
  }

  async function handleDelete() {
    if (!task) return;
    await del.mutateAsync(task.id);
    onClose();
  }

  async function toggleArchive() {
    if (!task) return;
    await update.mutateAsync({ id: task.id, input: { archived: !task.archivedAt } });
    onClose(); // archiving/unarchiving moves it between the active board and the Archived tab
  }

  return (
    <div className="fixed inset-0 z-[70] flex justify-end">
      <button
        type="button"
        className="app-dialog-backdrop motion-backdrop-in absolute inset-0"
        aria-label="Close"
        onClick={onClose}
      />
      <div
        className="motion-sheet-right relative z-10 flex h-full w-full max-w-[560px] flex-col bg-[var(--surface-0)] shadow-[0_12px_32px_-4px_rgba(0,0,0,0.18)]"
      >
        {isError && !task ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
            <p className="text-sm text-[var(--text-2)]">This task couldn&apos;t be opened. It may have been deleted, or it&apos;s on a client you can&apos;t see.</p>
            <Button type="button" variant="secondary" onClick={onClose}>Close</Button>
          </div>
        ) : isPending || !task ? (
          <div className="flex flex-1 items-center justify-center">
            <p className="widget-data-label animate-pulse">Loading task…</p>
          </div>
        ) : (
          <>
            {/* Header: where it is, what it is, and what state it's in. */}
            <div className="border-b border-[var(--border-2)] px-5 pb-3 pt-4 sm:px-6">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="app-eyebrow truncate" style={MONO}>{task.client.name}</span>
                    <button
                      type="button"
                      onClick={copyRef}
                      title="Copy reference"
                      className="inline-flex shrink-0 items-center gap-1 rounded-[5px] border border-[var(--border-2)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-4)] transition hover:text-[var(--text-2)]"
                      style={MONO}
                    >
                      {copied === "ref" ? <CheckIcon className="h-3 w-3 text-emerald-600" /> : <ClipboardDocumentIcon className="h-3 w-3" />}
                      {copied === "ref" ? "Copied" : taskRef(task.id)}
                    </button>
                  </div>
                  <h3 className="mt-1.5 text-lg font-semibold leading-snug tracking-[-0.02em] text-[var(--text-1)]">
                    {task.title}
                  </h3>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => void copyMarkdown()}
                    title="Copy the task as Markdown, for a PR, a ticket or an AI coding tool"
                    aria-label="Copy the task as Markdown"
                    className="shrink-0 rounded-[6px] p-1 text-[var(--text-4)] transition hover:bg-[var(--surface-1)] hover:text-[var(--text-1)]"
                  >
                    {copied === "md" ? <CheckIcon className="h-5 w-5 text-emerald-600" /> : <DocumentDuplicateIcon className="h-5 w-5" />}
                  </button>
                  <AskDispatchAboutTask clientSlug={task.client.slug} taskId={task.id} />
                  <button
                    type="button"
                    onClick={onClose}
                    aria-label="Close"
                    className="shrink-0 text-[var(--text-4)] transition hover:text-[var(--text-1)]"
                  >
                    <XMarkIcon className="h-5 w-5" />
                  </button>
                </div>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <StatusPicker status={task.status} pending={pendingStatus} disabled={update.isPending} onChange={(s) => void changeStatus(s)} />
                {task.archivedAt ? (
                  <span className="rounded-[4px] bg-[var(--surface-2)] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--text-3)]" style={MONO}>
                    Archived
                  </span>
                ) : null}
                {task.subtasks.length > 0 ? (
                  <span className="text-xs text-[var(--text-4)]" style={MONO}>
                    {task.subtaskDoneCount}/{task.subtasks.length} subtasks
                  </span>
                ) : null}
              </div>
            </div>

            <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-5 py-5 sm:px-6">
              {/* Properties: a compact grid of what's set. Unset optional fields fold into one line. */}
              <div>
                <div className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
                  <Prop icon={<UserGroupIcon className="h-3 w-3" />} label="Who" wide={task.assignees.length > 1}>
                    <span className="flex min-w-0 items-center gap-2">
                      <AssigneeStack users={task.assignees} size={20} />
                      <span className="truncate" title={task.assignees.map((a) => a.name).join(", ")}>
                        {task.assignees.length ? task.assignees.map((a) => a.name).join(", ") : <span className="text-[var(--text-4)]">Unassigned</span>}
                      </span>
                    </span>
                  </Prop>
                  <Prop icon={<FlagIcon className="h-3 w-3" />} label="Priority">
                    <span className="inline-flex items-center gap-1.5">
                      <TaskPriorityDot priority={task.priority} />
                      {TASK_PRIORITY_LABELS[task.priority]}
                    </span>
                  </Prop>
                  <Prop icon={<CalendarDaysIcon className="h-3 w-3" />} label="Due">
                    {task.dueDate ? <span style={MONO}>{formatDate(task.dueDate)}</span> : <span className="text-[var(--text-4)]">No date</span>}
                  </Prop>
                  {task.release ? (
                    <Prop icon={<RocketLaunchIcon className="h-3 w-3" />} label="Release">
                      <span className="truncate" style={MONO} title={releaseLabel(task.release)}>
                        {shownVersion(task.release)}
                      </span>
                    </Prop>
                  ) : null}
                  {task.featureBlock ? (
                    <Prop icon={<TagIcon className="h-3 w-3" />} label="Category">
                      <span className="truncate" title={task.featureBlock.name}>{task.featureBlock.name}</span>
                    </Prop>
                  ) : null}
                  {task.label ? (
                    <Prop icon={<TagIcon className="h-3 w-3" />} label="Label">
                      <TaskLabelBadge label={task.label} />
                    </Prop>
                  ) : null}
                  {task.estimateHours != null ? (
                    <Prop icon={<ClockIcon className="h-3 w-3" />} label="Estimate">
                      <span style={MONO}>{task.estimateHours}h</span>
                    </Prop>
                  ) : null}
                  {isProductCard(task) ? (
                    <Prop icon={<TagIcon className="h-3 w-3" />} label="Card" wide>
                      <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                        <ItemTypeChip itemType={task.itemType} />
                        <TierChip tier={task.tier} />
                        {task.area ? <span className="truncate text-[var(--text-2)]" title={task.area}>{task.area}</span> : null}
                      </span>
                    </Prop>
                  ) : task.productCard ? (
                    <Prop icon={<RocketLaunchIcon className="h-3 w-3" />} label="Delivers" wide>
                      <Link
                        href={`/app/portal/${task.client.slug}/tasks?task=${task.productCard.id}`}
                        className="flex min-w-0 items-center gap-1.5 hover:underline"
                        title={task.productCard.title}
                      >
                        <ItemTypeChip itemType={task.productCard.itemType} />
                        <span className="truncate">{task.productCard.title}</span>
                      </Link>
                    </Prop>
                  ) : null}
                </div>
                {unsetFields.length ? (
                  <button
                    type="button"
                    onClick={() => setEditing(true)}
                    className="mt-3 text-xs text-[var(--text-4)] transition hover:text-[var(--brand-700)]"
                  >
                    No {unsetFields.join(", ").replace(/, ([^,]*)$/, " or $1")} yet · <span className="font-medium underline-offset-2 hover:underline">Set</span>
                  </button>
                ) : null}
              </div>

              {/* Actions on the task itself: follow up, and block on the client. */}
              <div className="flex flex-wrap items-start gap-2">
                <FollowUpRow key={task.flag?.at ?? "none"} task={task} />
                <BlockedSection task={task} />
                <CardToolRow taskId={task.id} className={TOOL_BUTTON} />
              </div>

              {task.scribeSource ? <ScribeSourcePanel task={task} /> : null}

              <TextFieldSection
                task={task}
                field="description"
                label="Description"
                emptyText="No description yet. Add what needs doing and why…"
                onEdit={() => setEditing(true)}
                readiness={readiness}
              />

              <TextFieldSection
                task={task}
                field="acceptanceCriteria"
                label="Acceptance criteria"
                emptyText="No acceptance criteria yet. What does done look like?"
                onEdit={() => setEditing(true)}
                readiness={readiness}
              />

              {isProductCard(task) ? <DevTasksSection card={task} /> : null}

              {/* Subtasks */}
              <div>
                <p className="app-eyebrow mb-2">
                  Subtasks {task.subtasks.length > 0 ? `· ${task.subtaskDoneCount}/${task.subtasks.length}` : ""}
                </p>
                <div className="space-y-1.5">
                  {task.subtasks.map((s) => (
                    <div key={s.id} className="group flex items-center gap-2 rounded-[8px] border border-[var(--border-2)] bg-white px-3 py-2">
                      {pendingSubtaskId === s.id ? (
                        <Spinner size="sm" tone="brand" label="Saving" />
                      ) : (
                        <input
                          type="checkbox"
                          checked={s.status === "DONE"}
                          disabled={update.isPending}
                          onChange={(e) => toggleSubtask(s.id, e.target.checked)}
                          className="accent-[var(--brand-700)]"
                          aria-label={s.status === "DONE" ? "Mark subtask not done" : "Mark subtask done"}
                        />
                      )}
                      {/* Open the subtask in the edit form (rename, reassign, due,
                          priority, description) — a light modal, not a nested drawer. */}
                      <button
                        type="button"
                        onClick={() => setEditingSubtask(s)}
                        title="Edit subtask"
                        className={cn(
                          "min-w-0 flex-1 truncate text-left text-sm transition hover:text-[var(--brand-700)] hover:underline",
                          s.status === "DONE" ? "text-[var(--text-4)] line-through" : "text-[var(--text-1)]",
                        )}
                      >
                        {s.title}
                      </button>
                      <AssigneeStack users={s.assignees} size={18} />
                      <button
                        type="button"
                        onClick={() => setEditingSubtask(s)}
                        aria-label="Edit subtask"
                        className="shrink-0 rounded-[5px] p-1 text-[var(--text-4)] opacity-0 transition hover:bg-[var(--surface-1)] hover:text-[var(--text-2)] focus:opacity-100 group-hover:opacity-100"
                      >
                        <PencilIcon className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                  {task.subtasks.length === 0 ? <p className="text-xs text-[var(--text-4)]">No subtasks.</p> : null}
                </div>
                <div className="mt-2 flex items-center gap-2">
                  <input
                    className="app-input flex-1"
                    value={subtaskTitle}
                    onChange={(e) => setSubtaskTitle(e.target.value)}
                    placeholder="Add a subtask…"
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void addSubtask();
                    }}
                  />
                  <Button type="button" variant="secondary" onClick={addSubtask} loading={createSub.isPending} disabled={!subtaskTitle.trim()}>
                    Add
                  </Button>
                </div>
              </div>

              <ClientFeedbackSection task={task} alwaysShow={isProductCard(task) || Boolean(task.clientSignOff)} />

              {/* Attachments */}
              <TaskAttachments taskId={task.id} attachments={task.attachments} />

              {/* Notes */}
              <div>
                <p className="app-eyebrow mb-2">Notes {task.comments.length > 0 ? `· ${task.comments.length}` : ""}</p>
                <div className="space-y-2.5">
                  {task.comments.map((c) => (
                    <div key={c.id} className="flex gap-2.5">
                      <TaskAvatar user={c.author} size={24} />
                      <div className="min-w-0 flex-1 rounded-[8px] border border-[var(--border-2)] bg-white px-3 py-2">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="text-xs font-medium text-[var(--text-1)]">{c.author?.name ?? "Someone"}</span>
                          <span className="text-[10px] text-[var(--text-4)]" style={MONO}>{formatDate(c.createdAt)}</span>
                        </div>
                        <p className="mt-0.5 whitespace-pre-wrap text-sm text-[var(--text-2)]">
                          <MentionText body={c.body} selfId={selfId} />
                        </p>
                      </div>
                    </div>
                  ))}
                  {task.comments.length === 0 ? <p className="text-xs text-[var(--text-4)]">No notes yet.</p> : null}
                </div>
                <div className="mt-3 flex items-end gap-2">
                  <MentionInput
                    value={note}
                    onChange={setNote}
                    candidates={mentionCandidates}
                    placeholder="Add a note… (@ to mention)"
                    onSubmit={submitNote}
                  />
                  <Button type="button" variant="secondary" onClick={submitNote} loading={addComment.isPending} disabled={!note.trim()}>
                    Add
                  </Button>
                </div>
              </div>

              <p className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-[var(--border-2)] pt-3 text-[11px] text-[var(--text-4)]" style={MONO}>
                <span className="inline-flex items-center gap-1">
                  <UserIcon className="h-3 w-3" />
                  {task.createdBy?.name ? `Created by ${task.createdBy.name}` : "Creator unknown"}
                  {task.createdAt ? ` · ${formatDate(task.createdAt)}` : ""}
                </span>
                <span className="inline-flex items-center gap-1">
                  <ClockIcon className="h-3 w-3" />
                  Updated {formatDate(task.updatedAt)}
                </span>
              </p>
            </div>

            {/* Footer actions */}
            <div className="flex items-center justify-between gap-3 border-t border-[var(--border-2)] px-6 py-4">
              {!confirmDelete ? (
                <div className="flex items-center gap-4">
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(true)}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-4)] transition hover:text-[var(--danger-500)]"
                  >
                    <TrashIcon className="h-4 w-4" />
                    Delete
                  </button>
                  <button
                    type="button"
                    onClick={() => void toggleArchive()}
                    disabled={update.isPending}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-4)] transition hover:text-[var(--text-2)] disabled:opacity-50"
                  >
                    {pendingArchive ? (
                      <Spinner size="md" />
                    ) : task.archivedAt ? (
                      <ArchiveBoxXMarkIcon className="h-4 w-4" />
                    ) : (
                      <ArchiveBoxArrowDownIcon className="h-4 w-4" />
                    )}
                    {task.archivedAt ? "Unarchive" : "Archive"}
                  </button>
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  <span className="text-xs text-[var(--text-3)]">Delete this task?</span>
                  <Button type="button" variant="danger" onClick={handleDelete} loading={del.isPending}>
                    Yes
                  </Button>
                  <Button type="button" variant="tertiary" onClick={() => setConfirmDelete(false)}>
                    No
                  </Button>
                </div>
              )}
              <Button type="button" variant="primary" leadingIcon={<PencilIcon className="h-4 w-4" />} onClick={() => setEditing(true)}>
                Edit
              </Button>
            </div>
          </>
        )}
      </div>

      {editing && task ? <TaskFormModal task={task} lockClient onClose={() => setEditing(false)} /> : null}

      {/* Edit a subtask in the standard task form modal — no nested drawer. */}
      {editingSubtask ? (
        <TaskFormModal task={editingSubtask} lockClient onClose={() => setEditingSubtask(null)} />
      ) : null}
    </div>
  );
}
