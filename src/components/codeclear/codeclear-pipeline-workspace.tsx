"use client";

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
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { CSS } from "@dnd-kit/utilities";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { setCandidateCurrentClients } from "@/lib/api";
import { useCodeClearCandidates } from "@/hooks/use-codeclear";
import { refreshStaff } from "@/hooks/staff-refresh";
import { usePermissions } from "@/hooks/use-permissions";
import { useClientList } from "@/hooks/use-proposals";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/format";
import { rosterIndexFor } from "@/lib/gitwork-roster";
import {
  CodeClearTabs,
  EmptyState,
} from "@/components/codeclear/codeclear-shared";
import { ClientAvatar } from "@/components/codeclear/client-avatar";
import { ScheduleEditor } from "@/components/codeclear/schedule-editor";
import { AssignDevelopersDialog } from "@/components/codeclear/assign-developers-dialog";
import { Avatar } from "@/components/ui/avatar";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import {
  CalendarDaysIcon,
  EllipsisVerticalIcon,
  UserMinusIcon,
  UserPlusIcon,
} from "@heroicons/react/24/outline";
import { useQueryClient } from "@tanstack/react-query";
import type { CodeClearCandidateListItem } from "@/types/codeclear";

const UNASSIGNED_COLUMN_ID = "__unassigned__";

// Drag id is "<candidateId>::<sourceColumnId>" — we need to know which
// placement is being moved, since a dev can appear in multiple columns.
function makeDragId(candidateId: string, columnId: string) {
  return `${candidateId}::${columnId}`;
}

function parseDragId(dragId: string): { candidateId: string; columnId: string } | null {
  const idx = dragId.indexOf("::");
  if (idx === -1) return null;
  return { candidateId: dragId.slice(0, idx), columnId: dragId.slice(idx + 2) };
}

/**
 * Pipeline reframed as a client-engagement board with multi-client support.
 *
 * Columns are Portal clients + an "Unassigned" column. A dev appears in
 * every column they're currently engaged with — dragging a card from one
 * column to another MOVES the placement (closes the source, opens the
 * target). To add a dev to a second client without removing the first,
 * use the Current-client picker on the registry table or profile page.
 */
export function CodeClearPipelineWorkspace() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const toast = useToast();
  const { canManageCode } = usePermissions();
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor),
  );

  const candidatesQuery = useCodeClearCandidates({
    page: 1,
    pageSize: 200,
    sortBy: "createdAt",
    sortDir: "desc",
    // Only people with a Foundry login here: a record without one is a leftover or a duplicate
    // (Shahab, Waqar and Hassaan each had a seeded "no login" copy), not someone to place (§358).
    signedIn: true,
  });
  const clientsQuery = useClientList();
  const clients = useMemo(
    () => clientsQuery.data?.clients ?? [],
    [clientsQuery.data],
  );
  const candidates = useMemo(
    () => candidatesQuery.data?.items ?? [],
    [candidatesQuery.data],
  );

  // Optimistic overrides: candidateId -> set of clientIds currently assigned.
  // Updated synchronously on drag end before the API call lands.
  const [optimistic, setOptimistic] = useState<Record<string, string[]>>({});
  const [activeDragId, setActiveDragId] = useState<string | null>(null);
  // When set, the schedule editor modal is open for this dev.
  const [scheduleCandidateId, setScheduleCandidateId] = useState<string | null>(null);
  // When set, the assign dialog is open for this client column.
  const [assignColumn, setAssignColumn] = useState<{ id: string; name: string } | null>(null);
  const scheduleCandidate = scheduleCandidateId
    ? candidates.find((entry) => entry.id === scheduleCandidateId) ?? null
    : null;

  // Resolve each candidate's effective client set (optimistic beats stored).
  const effectiveClientIds = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const candidate of candidates) {
      const override = optimistic[candidate.id];
      if (override !== undefined) {
        map.set(candidate.id, override);
      } else {
        map.set(
          candidate.id,
          candidate.currentClients
            .map((entry) => entry.id)
            .filter((id): id is string => id !== null),
        );
      }
    }
    return map;
  }, [candidates, optimistic]);

  // For each column, list the candidates assigned to it. Unassigned column
  // shows candidates whose effective client set is empty.
  const grouped = useMemo(() => {
    const map = new Map<string, CodeClearCandidateListItem[]>();
    for (const candidate of candidates) {
      const assigned = effectiveClientIds.get(candidate.id) ?? [];
      if (assigned.length === 0) {
        const list = map.get(UNASSIGNED_COLUMN_ID) ?? [];
        list.push(candidate);
        map.set(UNASSIGNED_COLUMN_ID, list);
      } else {
        for (const clientId of assigned) {
          const list = map.get(clientId) ?? [];
          list.push(candidate);
          map.set(clientId, list);
        }
      }
    }
    for (const list of map.values()) {
      list.sort((a, b) => rosterIndexFor(a.name) - rosterIndexFor(b.name));
    }
    return map;
  }, [candidates, effectiveClientIds]);

  // Column order: clients with assigned devs first, then empty clients,
  // then Unassigned at the end. Alpha within each tier.
  const columns = useMemo(() => {
    const withClients: Array<{ id: string; name: string; logoUrl: string | null }> =
      clients.map((client) => ({
        id: client.id,
        name: client.name,
        logoUrl: client.logoUrl ?? null,
      }));
    // A client that isn't Active (paused, or waiting for review) isn't in that list, but someone
    // can still be on it. Without a column of its own, they showed nowhere on the board.
    if (clientsQuery.isSuccess) {
      const listed = new Set(withClients.map((client) => client.id));
      for (const candidate of candidates) {
        for (const client of candidate.currentClients) {
          if (!client.id || listed.has(client.id)) continue;
          listed.add(client.id);
          withClients.push({ id: client.id, name: client.name, logoUrl: null });
        }
      }
    }
    withClients.sort((a, b) => {
      const aHas = (grouped.get(a.id)?.length ?? 0) > 0;
      const bHas = (grouped.get(b.id)?.length ?? 0) > 0;
      if (aHas !== bHas) return aHas ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    return [
      ...withClients,
      { id: UNASSIGNED_COLUMN_ID, name: "Unassigned", logoUrl: null as string | null },
    ];
  }, [clients, candidates, clientsQuery.isSuccess, grouped]);

  const activeContext = activeDragId ? parseDragId(activeDragId) : null;
  const activeCandidate = activeContext
    ? candidates.find((entry) => entry.id === activeContext.candidateId) ?? null
    : null;

  function handleDragStart(event: DragStartEvent) {
    setActiveDragId(String(event.active.id));
  }

  function handleDragEnd(event: DragEndEvent) {
    const dragId = String(event.active.id);
    setActiveDragId(null);

    const parsed = parseDragId(dragId);
    if (!parsed || !event.over) return;
    const { candidateId, columnId: sourceColumnId } = parsed;

    const overRaw = String(event.over.id);
    // Dropping over a column → that column. Dropping over a card → use the
    // column the card's drag id was minted in.
    let targetColumnId: string;
    if (columns.find((column) => column.id === overRaw)) {
      targetColumnId = overRaw;
    } else {
      const overParsed = parseDragId(overRaw);
      targetColumnId = overParsed ? overParsed.columnId : UNASSIGNED_COLUMN_ID;
    }

    if (sourceColumnId === targetColumnId) return;

    const current = effectiveClientIds.get(candidateId) ?? [];
    // Move semantics: drop the source column from the assigned set, add
    // the target (unless target is Unassigned). Order is preserved.
    let next = current.filter((id) => id !== sourceColumnId);
    if (targetColumnId !== UNASSIGNED_COLUMN_ID && !next.includes(targetColumnId)) {
      next = [...next, targetColumnId];
    }

    void assign(candidateId, next);
  }

  function handleDragCancel() {
    setActiveDragId(null);
  }

  /** Show the change at once, save it, and let go of it when the reloaded list has it (or it failed). */
  async function assign(candidateId: string, next: string[]) {
    setOptimistic((prev) => ({ ...prev, [candidateId]: next }));
    try {
      await setCandidateCurrentClients(candidateId, next);
      await refreshStaff(queryClient);
    } catch (error) {
      toast.error("Couldn't change their clients", error instanceof Error ? error.message : undefined);
    } finally {
      setOptimistic((prev) => {
        const fresh = { ...prev };
        // A second move made while this one was saving owns the entry now.
        if (fresh[candidateId] === next) delete fresh[candidateId];
        return fresh;
      });
    }
  }

  // The card's menu: off this one client, still on the rest.
  function handleRemoveFromClient(candidateId: string, clientId: string) {
    const current = effectiveClientIds.get(candidateId) ?? [];
    if (current.includes(clientId)) void assign(candidateId, current.filter((id) => id !== clientId));
  }

  if (candidates.length === 0 && !candidatesQuery.isLoading) {
    return (
      <div className="space-y-6">
        <CodeClearTabs />
        {candidatesQuery.isError ? (
          <EmptyState title="Couldn't load the pipeline" body="Refresh the page to try again." />
        ) : (
          <EmptyState title="No devs in the pipeline yet" body="Add a developer under Staff → Developers and they'll appear here." />
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <CodeClearTabs />

      <div className="rounded-[10px] border border-[var(--border-2)] bg-[var(--surface-1)] px-4 py-3 text-sm text-[var(--text-3)]">
        <span className="font-medium text-[var(--text-2)]">Pipeline</span> shows every developer
        with a Foundry login and the clients they&apos;re on.
        {canManageCode ? (
          <>
            {" "}
            Drag a card to <em>move</em> them, or use{" "}
            <UserPlusIcon aria-hidden className="inline h-3.5 w-3.5 align-[-2px]" /> on a client to
            tick who&apos;s on it without moving anyone off their other clients. The same list opens
            from the client&apos;s Developers card in Portal.
          </>
        ) : null}
      </div>

      <DndContext
        sensors={sensors}
        collisionDetection={pointerWithin}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
        onDragCancel={handleDragCancel}
      >
        <div className="grid auto-cols-[280px] grid-flow-col gap-3 overflow-x-auto pb-3">
          {columns.map((column) => (
            <PipelineColumn
              key={column.id}
              column={column}
              candidates={grouped.get(column.id) ?? []}
              activeDragId={activeDragId}
              onCardClick={(candidateId) =>
                router.push(`/app/staff/hiring/candidates/${encodeURIComponent(candidateId)}`)
              }
              onSchedule={(candidateId) => setScheduleCandidateId(candidateId)}
              canManage={canManageCode}
              onRemoveFromClient={handleRemoveFromClient}
              onAssign={!canManageCode || column.id === UNASSIGNED_COLUMN_ID ? undefined : () => setAssignColumn({ id: column.id, name: column.name })}
            />
          ))}
        </div>

        <DragOverlay dropAnimation={null}>
          {activeCandidate ? <PipelineCard candidate={activeCandidate} isOverlay /> : null}
        </DragOverlay>
      </DndContext>

      {assignColumn ? (
        <AssignDevelopersDialog open onClose={() => setAssignColumn(null)} clientId={assignColumn.id} clientName={assignColumn.name} />
      ) : null}

      {scheduleCandidateId ? (
        <ScheduleModal
          candidateId={scheduleCandidateId}
          candidateName={scheduleCandidate?.name ?? "Dev"}
          onClose={() => setScheduleCandidateId(null)}
        />
      ) : null}
    </div>
  );
}

function ScheduleModal({
  candidateId,
  candidateName,
  onClose,
}: {
  candidateId: string;
  candidateName: string;
  onClose: () => void;
}) {
  return (
    <Modal open onClose={onClose} title={`${candidateName}'s schedule`} panelClassName="flex w-full max-w-2xl flex-col max-h-[calc(100dvh-5rem)] sm:max-h-[calc(100dvh-4rem)]">
      <p className="shrink-0 border-b border-[var(--border-2)] px-5 py-3 text-[13px] text-[var(--text-3)]">
        Every client {candidateName.split(" ")[0]} is on. Changes show on the Portal client page and in the iOS scheduler.
      </p>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
        <ScheduleEditor candidateId={candidateId} />
      </div>
      <div className="flex shrink-0 justify-end border-t border-[var(--border-2)] px-5 py-3">
        <Button type="button" variant="secondary" size="sm" onClick={onClose}>
          Done
        </Button>
      </div>
    </Modal>
  );
}

function PipelineColumn({
  column,
  candidates,
  activeDragId,
  onCardClick,
  onSchedule,
  canManage,
  onRemoveFromClient,
  onAssign,
}: {
  column: { id: string; name: string; logoUrl: string | null };
  candidates: CodeClearCandidateListItem[];
  activeDragId: string | null;
  onCardClick: (candidateId: string) => void;
  onSchedule: (candidateId: string) => void;
  /** Moving and removing need `code.manage`; without it the board is for reading. */
  canManage: boolean;
  onRemoveFromClient: (candidateId: string, clientId: string) => void;
  onAssign?: () => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: column.id });
  const isUnassigned = column.id === UNASSIGNED_COLUMN_ID;

  return (
    <section
      ref={setNodeRef}
      className={cn(
        "flex h-full min-h-[400px] flex-col rounded-[12px] border bg-[var(--surface-0)] transition",
        isOver
          ? "border-[var(--brand-500)] bg-[var(--surface-brand-soft)]"
          : "border-[var(--border-2)]",
      )}
    >
      <div className="flex items-center justify-between gap-2 border-b border-[var(--border-2)] px-3 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          {isUnassigned ? (
            <span
              className="h-2 w-2 shrink-0 rounded-full bg-[var(--text-4)]"
              aria-hidden
            />
          ) : (
            <ClientAvatar name={column.name} logoUrl={column.logoUrl} size="sm" />
          )}
          <p className="truncate text-sm font-semibold text-[var(--text-1)]">{column.name}</p>
        </div>
        <span className="flex shrink-0 items-center gap-1.5">
          <span className="font-mono text-[11px] text-[var(--text-4)]">{candidates.length}</span>
          {onAssign ? (
            <button
              type="button"
              onClick={onAssign}
              aria-label={`Assign developers to ${column.name}`}
              title={`Assign developers to ${column.name}`}
              className="flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--text-4)] transition hover:bg-[var(--surface-1)] hover:text-[var(--brand-700)]"
            >
              <UserPlusIcon className="h-4 w-4" />
            </button>
          ) : null}
        </span>
      </div>

      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3">
        {candidates.length === 0 ? (
          !onAssign ? (
            <p className="rounded-[8px] border border-dashed border-[var(--border-2)] px-3 py-6 text-center text-xs text-[var(--text-4)]">
              {isUnassigned ? "Everyone is on a client." : "Nobody on this client."}
            </p>
          ) : (
            <button
              type="button"
              onClick={onAssign}
              className="w-full rounded-[8px] border border-dashed border-[var(--border-2)] px-3 py-6 text-center text-xs text-[var(--text-4)] transition hover:border-[var(--brand-400)] hover:text-[var(--brand-700)]"
            >
              Drop a developer here, or assign
            </button>
          )
        ) : (
          candidates.map((candidate) => {
            const dragId = makeDragId(candidate.id, column.id);
            return (
              <DraggablePipelineCard
                key={dragId}
                dragId={dragId}
                candidate={candidate}
                isDragging={activeDragId === dragId}
                clientId={isUnassigned ? null : column.id}
                clientName={isUnassigned ? null : column.name}
                onClick={() => onCardClick(candidate.id)}
                onSchedule={() => onSchedule(candidate.id)}
                onRemoveFromClient={canManage ? onRemoveFromClient : undefined}
              />
            );
          })
        )}
      </div>
    </section>
  );
}

function DraggablePipelineCard({
  dragId,
  candidate,
  isDragging,
  clientId,
  clientName,
  onClick,
  onSchedule,
  onRemoveFromClient,
}: {
  dragId: string;
  candidate: CodeClearCandidateListItem;
  isDragging: boolean;
  clientId: string | null;
  clientName: string | null;
  onClick: () => void;
  onSchedule: () => void;
  onRemoveFromClient?: (candidateId: string, clientId: string) => void;
}) {
  const canMove = onRemoveFromClient !== undefined;
  const { attributes, listeners, setNodeRef, transform } = useDraggable({ id: dragId, disabled: !canMove });
  const style = transform
    ? { transform: CSS.Translate.toString(transform) }
    : undefined;

  if (isDragging) {
    return (
      <div className="h-[72px] rounded-[8px] border-2 border-dashed border-[var(--border-2)] bg-[var(--surface-1)] opacity-50" />
    );
  }

  return (
    <div ref={setNodeRef} style={style}>
      <PipelineCard
        candidate={candidate}
        handleProps={canMove ? { ...attributes, ...listeners } : undefined}
        clientId={clientId}
        clientName={clientName}
        onClick={onClick}
        onSchedule={onSchedule}
        onRemoveFromClient={onRemoveFromClient}
      />
    </div>
  );
}

function PipelineCard({
  candidate,
  handleProps,
  clientId,
  clientName,
  onClick,
  onSchedule,
  onRemoveFromClient,
  isOverlay,
}: {
  candidate: CodeClearCandidateListItem;
  /** What makes the grip draggable; left out where the card can't be moved. */
  handleProps?: React.HTMLAttributes<HTMLButtonElement>;
  clientId?: string | null;
  clientName?: string | null;
  onClick?: () => void;
  onSchedule?: () => void;
  onRemoveFromClient?: (candidateId: string, clientId: string) => void;
  isOverlay?: boolean;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  return (
    <div
      className={cn(
        "group cursor-pointer rounded-[10px] border bg-[var(--surface-0)] p-2.5 transition",
        isOverlay
          ? "rotate-[1deg] scale-[1.02] border-[var(--brand-500)] shadow-[0_16px_40px_rgba(29,78,216,0.18)]"
          : "border-[var(--border-2)] hover:border-[var(--brand-400)]",
      )}
    >
      <div className="flex items-center gap-2">
        {handleProps || isOverlay ? (
          <button
            type="button"
            {...handleProps}
            aria-label={`Move ${candidate.name}`}
            className="grid h-5 w-4 shrink-0 cursor-grab grid-cols-2 gap-[3px] text-[var(--text-4)] hover:text-[var(--text-2)] active:cursor-grabbing"
            onClick={(event) => event.stopPropagation()}
          >
            {Array.from({ length: 6 }).map((_, index) => (
              <span key={index} className="h-1 w-1 rounded-full bg-current" />
            ))}
          </button>
        ) : null}

        <button
          type="button"
          onClick={onClick}
          className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
        >
          <Avatar src={candidate.photoUrl ?? candidate.avatarUrl} name={candidate.name} size={34} />
          <span className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-[var(--text-1)]">{candidate.name}</p>
          <p className="mt-0.5 truncate text-xs text-[var(--text-4)]">{candidate.primaryStack || "Developer"}</p>
          {candidate.currentClients.length > 1 ? (
            <p className="mt-1 truncate font-mono text-[10px] text-[var(--text-4)]">
              +{candidate.currentClients.length - 1} other
              {candidate.currentClients.length - 1 === 1 ? "" : "s"}
            </p>
          ) : null}
          </span>
        </button>

        {!isOverlay && clientId && onRemoveFromClient ? (
          <div className="relative shrink-0">
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                setMenuOpen((open) => !open);
              }}
              aria-label={`Options for ${candidate.name}`}
              className="flex h-7 w-7 items-center justify-center rounded-[6px] border border-transparent text-[var(--text-4)] transition hover:border-[var(--border-2)] hover:bg-[var(--surface-1)] hover:text-[var(--text-2)]"
            >
              <EllipsisVerticalIcon className="h-4 w-4" />
            </button>
            {menuOpen ? (
              <>
                <div
                  className="fixed inset-0 z-10"
                  onClick={(event) => {
                    event.stopPropagation();
                    setMenuOpen(false);
                  }}
                />
                <div className="absolute right-0 top-full z-50 mt-1 w-52 overflow-hidden rounded-[8px] border border-[var(--border-2)] bg-[var(--surface-0)] shadow-lg">
                  <button
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      setMenuOpen(false);
                      onRemoveFromClient(candidate.id, clientId);
                    }}
                    className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-red-500 transition hover:bg-red-50"
                  >
                    <UserMinusIcon className="h-3.5 w-3.5 shrink-0" />
                    Remove from {clientName ?? "client"}
                  </button>
                </div>
              </>
            ) : null}
          </div>
        ) : null}
      </div>

      {!isOverlay && onSchedule ? (
        <div className="mt-2 flex justify-end">
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onSchedule();
            }}
            className="inline-flex items-center gap-1 rounded-[4px] border border-[var(--border-2)] bg-[var(--surface-0)] px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-[0.06em] text-[var(--text-3)] transition hover:border-[var(--brand-400)] hover:text-[var(--brand-700)]"
            aria-label={`Edit ${candidate.name}'s schedule`}
          >
            <CalendarDaysIcon className="h-3 w-3" />
            Schedule
          </button>
        </div>
      ) : null}
    </div>
  );
}
