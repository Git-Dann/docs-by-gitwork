"use client";

/**
 * The clients one person is placed on, as a list you tick (§359). The reverse of
 * AssignDevelopersDialog (one client, many developers): opened from a developer's card in
 * Staff → People, so placing someone doesn't mean leaving for Pipeline.
 *
 * Ticks come from `placedClientIds` (open placements), not `currentClients`, which also lists
 * clients a member leads. Saves through the same `current-clients` route as Pipeline
 * (`code.manage`), which keeps exactly the ticked set.
 */

import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { CheckIcon, MagnifyingGlassIcon } from "@heroicons/react/24/outline";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { ClientAvatar } from "@/components/codeclear/client-avatar";
import { useClientList } from "@/hooks/use-proposals";
import { refreshStaff } from "@/hooks/staff-refresh";
import { setCandidateCurrentClients } from "@/lib/api";
import type { StaffPerson } from "@/lib/staff";

const MONO = "var(--font-mono)";
/** Clients worth placing someone on. Archived ones only show if they're already ticked. */
const PLACEABLE = new Set(["ACTIVE", "INACTIVE", "PENDING_REVIEW"]);

export function PersonClientsDialog({ person, onClose }: { person: StaffPerson; onClose: () => void }) {
  const queryClient = useQueryClient();
  const clientsQ = useClientList({ status: "ALL" });
  const [picked, setPicked] = useState<string[]>(person.placedClientIds ?? []);
  const [q, setQ] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const original = useMemo(() => [...(person.placedClientIds ?? [])].sort().join(","), [person.placedClientIds]);
  const dirty = [...picked].sort().join(",") !== original;
  const firstName = (person.preferredName || person.name).split(" ")[0];

  const shown = useMemo(() => {
    const all = (clientsQ.data?.clients ?? []).filter((c) => PLACEABLE.has(c.status) || picked.includes(c.id));
    const needle = q.trim().toLowerCase();
    const list = needle ? all.filter((c) => c.name.toLowerCase().includes(needle)) : all;
    const was = new Set(person.placedClientIds ?? []);
    // Where they are now first, so the current picture reads at a glance; then A–Z.
    return [...list].sort((a, b) => Number(was.has(b.id)) - Number(was.has(a.id)) || a.name.localeCompare(b.name));
  }, [clientsQ.data, q, picked, person.placedClientIds]);

  async function save() {
    if (!person.recordId) return;
    setSaving(true);
    setError(null);
    try {
      await setCandidateCurrentClients(person.recordId, picked);
      await refreshStaff(queryClient);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "That didn't save. Try again.");
      setSaving(false);
    }
  }

  return (
    <Modal open onClose={onClose} title={`${firstName}'s clients`} panelClassName="flex w-full max-w-md flex-col max-h-[calc(100dvh-5rem)] sm:max-h-[calc(100dvh-4rem)]">
      <div className="shrink-0 space-y-2 border-b border-[var(--border-2)] px-4 py-3">
        <label className="relative block">
          <MagnifyingGlassIcon aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-4)]" />
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search clients"
            aria-label="Search clients"
            className="app-input w-full pl-9"
          />
        </label>
        <p className="text-[11px] uppercase tracking-[0.08em] text-[var(--text-4)]" style={{ fontFamily: MONO }}>
          {picked.length} ticked · untick to end a placement
        </p>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {clientsQ.isLoading ? (
          <p className="px-4 py-8 text-center text-sm text-[var(--text-4)]">Loading clients…</p>
        ) : clientsQ.isError ? (
          <div role="alert" className="px-4 py-8 text-center text-sm text-[var(--text-3)]">
            <p>Couldn&apos;t load the clients.</p>
            <Button type="button" variant="secondary" size="sm" className="mt-3" onClick={() => void clientsQ.refetch()}>
              Try again
            </Button>
          </div>
        ) : shown.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-[var(--text-4)]">{q ? "No client matches that." : "No clients yet."}</p>
        ) : (
          <ul className="divide-y divide-[var(--border-3)]">
            {shown.map((c) => {
              const on = picked.includes(c.id);
              return (
                <li key={c.id}>
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={on}
                    onClick={() => setPicked((prev) => (on ? prev.filter((id) => id !== c.id) : [...prev, c.id]))}
                    className="flex min-h-[48px] w-full items-center gap-3 px-4 py-2 text-left transition hover:bg-[var(--surface-1)]"
                  >
                    <ClientAvatar name={c.name} logoUrl={c.logoUrl ?? null} size="sm" />
                    <span className="min-w-0 flex-1 truncate text-[14px] text-[var(--text-1)]">{c.name}</span>
                    <span
                      aria-hidden
                      className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-[6px] border transition ${
                        on ? "border-[var(--brand-700)] bg-[var(--brand-700)] text-white" : "border-[var(--border-1)] bg-[var(--surface-0)]"
                      }`}
                    >
                      {on ? <CheckIcon className="h-3.5 w-3.5" strokeWidth={2.5} /> : null}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="flex shrink-0 items-center justify-between gap-3 border-t border-[var(--border-2)] px-4 py-3">
        <p className="min-w-0 text-[12px] text-[var(--danger-700)]" role={error ? "alert" : undefined}>
          {error ?? ""}
        </p>
        <div className="flex shrink-0 gap-2">
          <Button type="button" variant="tertiary" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" variant="primary" size="sm" onClick={save} disabled={!dirty || saving}>
            {saving ? "Saving…" : "Save"}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
