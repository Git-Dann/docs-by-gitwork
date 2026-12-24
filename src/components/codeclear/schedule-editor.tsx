"use client";

import {
  ArrowPathIcon,
  CodeBracketIcon,
  PlusIcon,
  SparklesIcon,
  TrashIcon,
} from "@heroicons/react/24/outline";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { DatePicker } from "@/components/ui/date-picker";
import { useToast } from "@/components/ui/toast";
import { placementState } from "@/components/codeclear/candidate-parts";
import {
  useCodeClearCandidate,
  useCreatePlacement,
  useDeletePlacement,
  useRunPlacementValidation,
  useUpdatePlacement,
} from "@/hooks/use-codeclear";
import { usePermissions } from "@/hooks/use-permissions";
import { useClientDetail, useClientList } from "@/hooks/use-proposals";
import { cn, formatDate } from "@/lib/format";
import type { CodeClearPlacementRecord } from "@/types/codeclear";
import { Skeleton } from "@/components/ui/motion/skeleton";

/**
 * Dev-scoped schedule editor. Lists every placement (active + upcoming +
 * closed) with inline edit for client, project, dates, allocation %, notes.
 * Add new row + delete. Opened from Pipeline, in a modal for one dev.
 *
 * Edits go through the standard Placement endpoints; the hooks refresh every
 * other place that shows them (Developers, Pipeline, profile, Portal).
 * Without `code.manage` it is a read-only list.
 */
export function ScheduleEditor({ candidateId }: { candidateId: string }) {
  const toast = useToast();
  const { canManageCode } = usePermissions();
  const candidateQuery = useCodeClearCandidate(candidateId);
  const clientsQuery = useClientList();
  const createMutation = useCreatePlacement(candidateId);
  const updateMutation = useUpdatePlacement(candidateId);
  const deleteMutation = useDeletePlacement(candidateId);
  const runValidationMutation = useRunPlacementValidation(candidateId);

  const candidate = candidateQuery.data?.candidate ?? null;
  const clients = clientsQuery.data?.clients ?? [];
  const placements = candidate?.placements ?? [];
  // The candidate's GitHub handle is required for any scoped scan — the
  // scoped-scan endpoint also enforces this, but we use it here to disable
  // the Run button up-front and surface a helpful hint.
  const candidateHandle = candidate?.githubHandle ?? null;

  const [newRowOpen, setNewRowOpen] = useState(false);

  const failed = (title: string) => (error: unknown) =>
    toast.error(title, error instanceof Error ? error.message : undefined);

  return (
    <div className="space-y-3">
      {candidateQuery.isLoading ? (
        <div className="space-y-2">
          <Skeleton className="h-12 rounded-[8px]" />
          <Skeleton className="h-12 rounded-[8px]" />
        </div>
      ) : !candidate ? (
        <p role="alert" className="py-4 text-center text-sm text-[var(--danger-500)]">
          Couldn&apos;t load their schedule. Close this and try again.
        </p>
      ) : placements.length === 0 ? (
        <div className="rounded-[10px] border border-dashed border-[var(--border-2)] bg-[var(--surface-1)] px-4 py-6 text-center text-sm text-[var(--text-4)]">
          No scheduled blocks yet.{canManageCode ? " Add one below." : ""}
        </div>
      ) : (
        <ul className="space-y-2">
          {placements.map((placement) => (
            <PlacementRow
              key={placement.id}
              placement={placement}
              clients={clients}
              canManage={canManageCode}
              candidateHandle={candidateHandle}
              isMutating={updateMutation.isPending || deleteMutation.isPending}
              isRunningValidation={
                runValidationMutation.isPending &&
                runValidationMutation.variables === placement.id
              }
              onSave={(input) =>
                updateMutation.mutateAsync({ placementId: placement.id, input })
              }
              onDelete={() => deleteMutation.mutate(placement.id, { onError: failed("Couldn't remove it") })}
              onRunValidation={() =>
                runValidationMutation.mutate(placement.id, { onError: failed("The scan didn't run") })
              }
            />
          ))}
        </ul>
      )}

      {!candidate || !canManageCode ? null : newRowOpen ? (
        <NewPlacementRow
          clients={clients}
          isSaving={createMutation.isPending}
          onCancel={() => setNewRowOpen(false)}
          onSave={async (input) => {
            await createMutation.mutateAsync({
              clientId: input.clientId,
              clientName: input.clientName,
              projectName: input.projectName,
              startDate: input.startDate,
              endDate: input.endDate,
              allocationPercent: input.allocationPercent,
              notes: input.notes,
            });
            setNewRowOpen(false);
          }}
        />
      ) : (
        <Button
          type="button"
          variant="secondary"
          size="sm"
          leadingIcon={<PlusIcon className="h-3.5 w-3.5" />}
          onClick={() => setNewRowOpen(true)}
        >
          Add scheduled block
        </Button>
      )}
    </div>
  );
}

// ─── Row components ───────────────────────────────────────────────────────────

type EditFormValue = {
  clientId: string | null;
  clientName: string;
  projectName: string;
  startDate: string; // YYYY-MM-DD
  endDate: string; // "" or YYYY-MM-DD
  allocationPercent: string; // string for controlled inputs
  notes: string;
  // Per-engagement repo scope — drives the scoped GitHub validation scan.
  clientPlatformId: string | null;
  /** As typed, "apps/web, packages/auth": split on save, so a comma can be typed. */
  repoPaths: string;
  repoBranch: string;
};

function toEditValue(placement: CodeClearPlacementRecord): EditFormValue {
  return {
    clientId: placement.clientId,
    clientName: placement.clientName,
    projectName: placement.projectName,
    startDate: placement.startDate.slice(0, 10),
    endDate: placement.endDate ? placement.endDate.slice(0, 10) : "",
    allocationPercent: String(placement.allocationPercent),
    notes: placement.notes ?? "",
    clientPlatformId: placement.clientPlatformId,
    repoPaths: placement.repoPaths.join(", "),
    repoBranch: placement.repoBranch ?? "",
  };
}

function splitPaths(text: string): string[] {
  return text
    .split(",")
    .map((path) => path.trim())
    .filter(Boolean);
}

/** Why Save is off, in words. Null when the block can be saved. */
function blockProblem(value: EditFormValue): string | null {
  if (value.startDate && value.endDate && value.endDate < value.startDate) return "The end date is before the start.";
  return null;
}

function PlacementRow({
  placement,
  clients,
  canManage,
  candidateHandle,
  isMutating,
  isRunningValidation,
  onSave,
  onDelete,
  onRunValidation,
}: {
  placement: CodeClearPlacementRecord;
  clients: Array<{ id: string; name: string; slug?: string }>;
  canManage: boolean;
  candidateHandle: string | null;
  isMutating: boolean;
  isRunningValidation: boolean;
  onSave: (input: {
    clientId?: string | null;
    clientName?: string;
    projectName?: string;
    startDate?: string;
    endDate?: string | null;
    allocationPercent?: number;
    notes?: string | null;
    clientPlatformId?: string | null;
    repoPaths?: string[];
    repoBranch?: string | null;
  }) => Promise<unknown>;
  onDelete: () => void;
  onRunValidation: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState<EditFormValue>(() => toEditValue(placement));
  const [error, setError] = useState<string | null>(null);
  // Asked in the row, not in a second dialog: this list is already inside one.
  const [confirming, setConfirming] = useState(false);

  // Look up the slug for the placement's current client so we can fetch its
  // platforms. We use the EDITED value when the form is open so changing the
  // client also refreshes the platform list. Falls back to the placement's
  // saved clientId for the read view + initial edit state.
  const activeClientId = editing ? value.clientId : placement.clientId;
  const activeClient = clients.find((c) => c.id === activeClientId) ?? null;
  // useClientDetail() is keyed on slug — only fires when we actually have one,
  // and React Query dedupes the same slug across multiple rows on the page.
  const clientDetailQuery = useClientDetail(activeClient?.slug ?? "");
  const platforms = clientDetailQuery.data?.platforms ?? [];

  function startEdit() {
    setValue(toEditValue(placement));
    setError(null);
    setEditing(true);
  }

  async function commit() {
    const next: Parameters<typeof onSave>[0] = {
      projectName: value.projectName,
      startDate: value.startDate,
      endDate: value.endDate || null,
      allocationPercent: Number(value.allocationPercent) || 100,
      notes: value.notes || null,
      // Repo scope — always sent so clearing the platform / paths writes through.
      clientPlatformId: value.clientPlatformId,
      repoPaths: splitPaths(value.repoPaths),
      repoBranch: value.repoBranch.trim() || null,
      clientId: value.clientId,
    };
    const matched = clients.find((c) => c.id === value.clientId);
    if (matched) next.clientName = matched.name;
    setError(null);
    try {
      await onSave(next);
      setEditing(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "That didn't save. Try again.");
    }
  }

  const { isPast, isUpcoming } = placementState(placement);
  const isOpenEnded = !placement.endDate;

  if (!editing) {
    // Scope summary props for the footer block. Three states: no platform
    // linked → empty hint, platform linked but no repo URL → "add a repo URL
    // to this platform in Portal", platform with repo URL → show targets +
    // last-scan + Run button.
    const hasPlatform = Boolean(placement.clientPlatformId);
    const hasRepoUrl = Boolean(placement.clientPlatformRepoUrl);
    const scopedSummary = formatScopedScanSummary(placement);

    return (
      <li className="rounded-[10px] border border-[var(--border-2)] bg-white px-4 py-3">
        <div className="flex items-start gap-3">
          <span
            className={cn(
              "mt-1.5 h-2 w-2 shrink-0 rounded-full",
              isPast
                ? "bg-[var(--text-4)]"
                : isUpcoming
                  ? "bg-amber-500"
                  : "bg-emerald-500",
            )}
            aria-hidden
            title={isPast ? "Past" : isUpcoming ? "Upcoming" : "Active"}
          />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-baseline gap-2">
              <p className="text-sm font-semibold text-[var(--text-1)]">{placement.clientName}</p>
              <span className="text-xs text-[var(--text-4)]">·</span>
              <p className="truncate text-xs text-[var(--text-3)]">{placement.projectName}</p>
              <span className="ml-auto inline-flex items-center rounded-[4px] border border-[var(--border-2)] bg-[var(--surface-1)] px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--text-3)]">
                {placement.allocationPercent}%
              </span>
            </div>
            <p className="mt-1 font-mono text-[11px] text-[var(--text-4)]">
              {formatDate(placement.startDate)}
              {isOpenEnded ? " → present" : ` → ${formatDate(placement.endDate!)}`}
            </p>
            {placement.notes ? (
              <p className="mt-1 text-xs italic text-[var(--text-4)]">{placement.notes}</p>
            ) : null}
          </div>
          {canManage ? (
            <div className="flex items-center gap-1">
              <Button type="button" variant="secondary" size="xs" onClick={startEdit}>
                Edit
              </Button>
              <Button
                type="button"
                variant="tertiary"
                size="xs"
                leadingIcon={<TrashIcon className="h-3 w-3" />}
                onClick={() => setConfirming(true)}
                disabled={isMutating}
              >
                Delete
              </Button>
            </div>
          ) : null}
        </div>

        {confirming ? (
          <div role="alert" className="mt-3 flex flex-wrap items-center gap-3 rounded-[8px] border border-[var(--danger-200)] bg-[var(--danger-50)] px-3 py-2">
            <p className="min-w-0 flex-1 text-[12px] leading-5 text-[var(--danger-700)]">
              Remove this block? It goes from their history too. If they did the work, give it an end date instead.
            </p>
            <Button type="button" variant="secondary" size="xs" onClick={() => setConfirming(false)}>
              Keep it
            </Button>
            <Button type="button" variant="danger" size="xs" onClick={onDelete} loading={isMutating}>
              Remove
            </Button>
          </div>
        ) : null}

        {/* ── Repo scope footer — per-engagement scoped validation. */}
        <div className="mt-3 flex flex-wrap items-center gap-3 rounded-[8px] border border-dashed border-[var(--border-2)] bg-[var(--surface-1)] px-3 py-2">
          <CodeBracketIcon className="h-3.5 w-3.5 shrink-0 text-[var(--text-4)]" aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--text-4)]">
              Repo scope
            </p>
            {hasPlatform && hasRepoUrl ? (
              <div className="mt-0.5 space-y-0.5">
                <p className="truncate text-xs text-[var(--text-2)]">
                  {placement.clientPlatformName}
                  {placement.repoPaths.length > 0 ? (
                    <>
                      <span className="text-[var(--text-4)]"> · </span>
                      <span className="font-mono text-[11px] text-[var(--text-3)]">
                        {placement.repoPaths.join(", ")}
                      </span>
                    </>
                  ) : (
                    <span className="text-[var(--text-4)]"> · whole repo</span>
                  )}
                  {placement.repoBranch ? (
                    <span className="font-mono text-[11px] text-[var(--text-4)]">
                      {" "}@{placement.repoBranch}
                    </span>
                  ) : null}
                </p>
                <p className="font-mono text-[10px] text-[var(--text-4)]">{scopedSummary}</p>
              </div>
            ) : hasPlatform && !hasRepoUrl ? (
              <p className="mt-0.5 text-[11px] text-amber-700">
                Linked to {placement.clientPlatformName}, but it has no repo URL.
                Add one in Portal → this client → Platforms.
              </p>
            ) : (
              <p className="mt-0.5 text-[11px] text-[var(--text-4)]">
                {canManage ? "Edit this block to link a platform and tag the paths this dev owns." : "No repo linked."}
              </p>
            )}
          </div>
          {canManage && hasPlatform && hasRepoUrl ? (
            <Button
              type="button"
              variant="secondary"
              size="xs"
              leadingIcon={
                isRunningValidation ? (
                  <ArrowPathIcon className="h-3 w-3 animate-spin" />
                ) : (
                  <SparklesIcon className="h-3 w-3" />
                )
              }
              onClick={onRunValidation}
              disabled={isRunningValidation || !candidateHandle}
              title={
                !candidateHandle
                  ? "This developer has no GitHub handle on file."
                  : undefined
              }
            >
              {isRunningValidation ? "Scanning…" : "Run scoped validation"}
            </Button>
          ) : null}
        </div>
      </li>
    );
  }

  return (
    <li className="rounded-[10px] border border-[var(--brand-300)] bg-[var(--surface-brand-soft)] px-4 py-3">
      <PlacementEditFields
        value={value}
        onChange={setValue}
        clients={clients}
        platforms={platforms}
        platformsLoading={clientDetailQuery.isLoading}
      />
      <FormError message={blockProblem(value) ?? error} />
      <div className="mt-3 flex justify-end gap-2">
        <Button type="button" variant="secondary" size="sm" onClick={() => setEditing(false)}>
          Cancel
        </Button>
        <Button
          type="button"
          variant="primary"
          size="sm"
          onClick={commit}
          disabled={isMutating || !value.startDate || !value.projectName.trim() || blockProblem(value) !== null}
        >
          Save
        </Button>
      </div>
    </li>
  );
}

function FormError({ message }: { message: string | null }) {
  return message ? (
    <p role="alert" className="mt-2 text-[12px] text-[var(--danger-500)]">
      {message}
    </p>
  ) : null;
}

/**
 * Build a compact "Last scanned …" or "Never scanned" suffix used in the
 * read-view repo-scope summary block.
 */
function formatScopedScanSummary(placement: CodeClearPlacementRecord): string {
  if (!placement.lastScopedScanAt) return "Never scanned for this engagement.";
  const dt = new Date(placement.lastScopedScanAt);
  const diffMs = Date.now() - dt.getTime();
  const days = Math.floor(diffMs / (1000 * 60 * 60 * 24));
  if (days < 1) return "Last scanned today.";
  if (days === 1) return "Last scanned yesterday.";
  if (days < 30) return `Last scanned ${days}d ago.`;
  return `Last scanned ${formatDate(placement.lastScopedScanAt)}.`;
}

function NewPlacementRow({
  clients,
  isSaving,
  onSave,
  onCancel,
}: {
  clients: Array<{ id: string; name: string }>;
  isSaving: boolean;
  onSave: (input: {
    clientId: string | undefined;
    clientName: string;
    projectName: string;
    startDate: string;
    endDate: string | null;
    allocationPercent: number;
    notes: string | null;
  }) => Promise<void>;
  onCancel: () => void;
}) {
  const today = new Date().toISOString().slice(0, 10);
  const [value, setValue] = useState<EditFormValue>({
    clientId: null,
    clientName: "",
    projectName: "Active engagement",
    startDate: today,
    endDate: "",
    allocationPercent: "100",
    notes: "",
    // Repo scope can't be set until a Placement exists (the platform picker
    // depends on the chosen client's platforms). Defaults are noop fields
    // the new-row form doesn't render — admin sets these via Edit after save.
    clientPlatformId: null,
    repoPaths: "",
    repoBranch: "",
  });
  const [error, setError] = useState<string | null>(null);

  async function commit() {
    const clientName = clients.find((c) => c.id === value.clientId)?.name ?? value.clientName;
    if (!clientName.trim() || !value.projectName.trim() || !value.startDate) return;
    setError(null);
    try {
      await onSave({
        clientId: value.clientId ?? undefined,
        clientName,
        projectName: value.projectName,
        startDate: value.startDate,
        endDate: value.endDate || null,
        allocationPercent: Number(value.allocationPercent) || 100,
        notes: value.notes || null,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "That didn't save. Try again.");
    }
  }

  return (
    <div className="rounded-[10px] border border-[var(--brand-300)] bg-[var(--surface-brand-soft)] px-4 py-3">
      <PlacementEditFields
        value={value}
        onChange={setValue}
        clients={clients}
      />
      <FormError message={blockProblem(value) ?? error} />
      <div className="mt-3 flex justify-end gap-2">
        <Button type="button" variant="secondary" size="sm" onClick={onCancel}>
          Cancel
        </Button>
        <Button
          type="button"
          variant="primary"
          size="sm"
          onClick={commit}
          loading={isSaving}
          disabled={
            isSaving ||
            !value.projectName.trim() ||
            !value.startDate ||
            !value.clientId ||
            blockProblem(value) !== null
          }
        >
          Add block
        </Button>
      </div>
    </div>
  );
}

function PlacementEditFields({
  value,
  onChange,
  clients,
  platforms,
  platformsLoading = false,
}: {
  value: EditFormValue;
  onChange: (next: EditFormValue) => void;
  clients: Array<{ id: string; name: string }>;
  /** Optional — supplied by the edit view (per existing placement). The
   * new-row form omits it because there's no client picked yet at render
   * time. */
  platforms?: Array<{ id: string; name: string; repoUrl: string | null }>;
  platformsLoading?: boolean;
}) {
  function patch<K extends keyof EditFormValue>(key: K, next: EditFormValue[K]) {
    onChange({ ...value, [key]: next });
  }
  // The repo scope was for the old client's platform, so it goes with it.
  function changeClient(id: string) {
    const name = clients.find((c) => c.id === id)?.name ?? "";
    onChange({ ...value, clientId: id || null, clientName: name, clientPlatformId: null, repoPaths: "", repoBranch: "" });
  }
  // A client that is no longer Active isn't in the list, but this block may be theirs.
  const unlisted = value.clientId && !clients.some((c) => c.id === value.clientId);
  return (
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
      <label className="space-y-1">
        <span className="text-[11px] font-medium uppercase tracking-[0.06em] text-[var(--text-4)]">
          Client
        </span>
        <select
          value={value.clientId ?? ""}
          onChange={(event) => changeClient(event.target.value)}
          className="app-select h-9 w-full text-xs"
        >
          <option value="">Select a client…</option>
          {unlisted ? <option value={value.clientId ?? ""}>{value.clientName}</option> : null}
          {clients.map((client) => (
            <option key={client.id} value={client.id}>
              {client.name}
            </option>
          ))}
        </select>
      </label>
      <label className="space-y-1">
        <span className="text-[11px] font-medium uppercase tracking-[0.06em] text-[var(--text-4)]">
          Project
        </span>
        <input
          value={value.projectName}
          onChange={(event) => patch("projectName", event.target.value)}
          className="app-input h-9 w-full text-xs"
          placeholder="e.g. Sprint 2 platform"
        />
      </label>
      <label className="space-y-1">
        <span className="text-[11px] font-medium uppercase tracking-[0.06em] text-[var(--text-4)]">
          Start
        </span>
        <DatePicker aria-label="Start" className="w-full" value={value.startDate} onChange={(next) => patch("startDate", next)} />
      </label>
      <label className="space-y-1">
        <span className="text-[11px] font-medium uppercase tracking-[0.06em] text-[var(--text-4)]">
          End <span className="text-[var(--text-4)] normal-case">(blank = open)</span>
        </span>
        <DatePicker aria-label="End" className="w-full" value={value.endDate} min={value.startDate || undefined} onChange={(next) => patch("endDate", next)} />
      </label>
      <label className="space-y-1">
        <span className="text-[11px] font-medium uppercase tracking-[0.06em] text-[var(--text-4)]">
          Allocation %
        </span>
        <input
          type="number"
          min={1}
          max={100}
          value={value.allocationPercent}
          onChange={(event) => patch("allocationPercent", event.target.value)}
          className="app-input h-9 w-full text-xs"
        />
      </label>
      <label className="space-y-1 sm:col-span-2">
        <span className="text-[11px] font-medium uppercase tracking-[0.06em] text-[var(--text-4)]">
          Notes
        </span>
        <input
          value={value.notes}
          onChange={(event) => patch("notes", event.target.value)}
          className="app-input h-9 w-full text-xs"
          placeholder="Optional"
        />
      </label>

      {/* ── Repo scope inputs (only rendered when the parent supplies a
            platforms list, i.e. for existing placements with a known client). */}
      {platforms !== undefined ? (
        <div className="rounded-[8px] border border-dashed border-[var(--brand-300)] bg-white px-3 py-2.5 sm:col-span-2">
          <p className="flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--text-4)]">
            <CodeBracketIcon className="h-3 w-3" aria-hidden />
            Repo scope
          </p>
          <p className="mt-1 text-[11px] text-[var(--text-3)]">
            Pin this engagement to a specific repo + paths so a scoped GitHub
            validation scan only counts work this dev did for this client.
          </p>
          <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
            <label className="space-y-1">
              <span className="text-[11px] font-medium uppercase tracking-[0.06em] text-[var(--text-4)]">
                Platform
              </span>
              <select
                value={value.clientPlatformId ?? ""}
                onChange={(event) =>
                  patch("clientPlatformId", event.target.value || null)
                }
                className="app-select h-9 w-full text-xs"
                disabled={platformsLoading}
              >
                <option value="">
                  {platformsLoading
                    ? "Loading platforms…"
                    : platforms.length === 0
                      ? "No platforms on this client yet"
                      : "— not linked —"}
                </option>
                {platforms.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                    {p.repoUrl ? "" : " (no repo URL)"}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[11px] font-medium uppercase tracking-[0.06em] text-[var(--text-4)]">
                Branch <span className="text-[var(--text-4)] normal-case">(optional)</span>
              </span>
              <input
                value={value.repoBranch}
                onChange={(event) => patch("repoBranch", event.target.value)}
                className="app-input h-9 w-full text-xs"
                placeholder="default branch"
              />
            </label>
            <label className="space-y-1 sm:col-span-2">
              <span className="text-[11px] font-medium uppercase tracking-[0.06em] text-[var(--text-4)]">
                Paths <span className="text-[var(--text-4)] normal-case">(comma-separated, blank = whole repo)</span>
              </span>
              <input
                value={value.repoPaths}
                onChange={(event) => patch("repoPaths", event.target.value)}
                className="app-input h-9 w-full text-xs"
                placeholder="apps/web, packages/auth"
              />
            </label>
          </div>
        </div>
      ) : null}
    </div>
  );
}
