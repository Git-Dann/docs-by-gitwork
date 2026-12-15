"use client";

/**
 * Who works on a client, as a list you tick (§358). One dialog, opened from Portal's Developers
 * card and from a client's column in Staff → Pipeline, so a developer can be placed from where
 * you are looking at the client rather than only by dragging a card.
 *
 * Lists developers with a Foundry login only (`signedIn`), the same as Pipeline. Ticking keeps
 * every other client the developer is on: it adds or ends just this one placement, through the
 * same `current-clients` route Pipeline's drag uses (gated by `code.manage`).
 */

import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { CheckIcon, MagnifyingGlassIcon } from "@heroicons/react/24/outline";
import { Modal } from "@/components/ui/modal";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { useCodeClearCandidates } from "@/hooks/use-codeclear";
import { setCandidateCurrentClients } from "@/lib/api";
import type { CodeClearCandidateListItem } from "@/types/codeclear";

const MONO = "var(--font-mono)";

export function AssignDevelopersDialog({
  open,
  onClose,
  clientId,
  clientName,
  clientSlug,
}: {
  open: boolean;
  onClose: () => void;
  clientId: string;
  clientName: string;
  /** Portal's detail query to refresh, when opened from there. */
  clientSlug?: string;
}) {
  const a = useAssignDevelopers(clientId, clientSlug);
  return (
    <Modal open={open} onClose={onClose} title={`Developers on ${clientName}`} panelClassName="flex w-full max-w-lg flex-col max-h-[calc(100dvh-5rem)] sm:max-h-[calc(100dvh-4rem)]">
      <div className="shrink-0 border-b border-[var(--border-2)] px-4 py-3">
        <AssignDevelopersSearch a={a} clientName={clientName} />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <AssignDevelopersRows a={a} clientId={clientId} />
      </div>
      <div className="flex shrink-0 items-center justify-between gap-3 border-t border-[var(--border-2)] px-4 py-3">
        <p className="min-w-0 text-[12px] text-rose-700" role={a.error ? "alert" : undefined}>
          {a.error ?? ""}
        </p>
        <Button type="button" variant="secondary" size="sm" onClick={onClose}>
          Done
        </Button>
      </div>
    </Modal>
  );
}

/**
 * The same list inside another form, e.g. Portal's Edit client (§361). Each tick saves at once,
 * like the dialog, so the list never disagrees with Staff and Pipeline.
 */
export function AssignDevelopersPanel({ clientId, clientName, clientSlug }: { clientId: string; clientName: string; clientSlug?: string }) {
  const a = useAssignDevelopers(clientId, clientSlug);
  return (
    <div>
      <AssignDevelopersSearch a={a} clientName={clientName} />
      <div className="mt-2 max-h-[300px] overflow-y-auto rounded-[12px] border border-[var(--border-2)]">
        <AssignDevelopersRows a={a} clientId={clientId} />
      </div>
      {a.error ? (
        <p role="alert" className="mt-1.5 text-[12px] text-rose-700">
          {a.error}
        </p>
      ) : null}
    </div>
  );
}

type Assign = ReturnType<typeof useAssignDevelopers>;

function useAssignDevelopers(clientId: string, clientSlug?: string) {
  const queryClient = useQueryClient();
  const query = useCodeClearCandidates({ page: 1, pageSize: 200, sortBy: "name", sortDir: "asc", signedIn: true });
  const [q, setQ] = useState("");
  // What this dialog has set, per developer, until the list reloads with it.
  const [local, setLocal] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const devs = useMemo(() => query.data?.items ?? [], [query.data]);
  const onClient = (d: CodeClearCandidateListItem) => local[d.id] ?? d.currentClients.some((c) => c.id === clientId);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = needle
      ? devs.filter((d) => `${d.name} ${d.primaryStack} ${d.techStacks.join(" ")}`.toLowerCase().includes(needle))
      : devs;
    // Who's on it first, then everyone else; alphabetical within each.
    return [...list].sort((a, b) => Number(onClient(b)) - Number(onClient(a)) || a.name.localeCompare(b.name));
    // onClient reads `local`, which is in the deps through it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [devs, q, local, clientId]);

  const count = devs.filter(onClient).length;

  async function toggle(d: CodeClearCandidateListItem) {
    const on = !onClient(d);
    const others = d.currentClients.map((c) => c.id).filter((id): id is string => Boolean(id) && id !== clientId);
    setBusy(d.id);
    setError(null);
    setLocal((prev) => ({ ...prev, [d.id]: on }));
    try {
      await setCandidateCurrentClients(d.id, on ? [...others, clientId] : others);
      await queryClient.invalidateQueries({ queryKey: ["codeclear", "candidates"] });
      queryClient.invalidateQueries({ queryKey: ["codeclear", "candidate", d.id] });
      if (clientSlug) queryClient.invalidateQueries({ queryKey: ["client", clientSlug] });
      setLocal((prev) => {
        const next = { ...prev };
        delete next[d.id];
        return next;
      });
    } catch (e) {
      setLocal((prev) => {
        const next = { ...prev };
        delete next[d.id];
        return next;
      });
      setError(e instanceof Error ? e.message : "That didn't save. Try again.");
    } finally {
      setBusy(null);
    }
  }

  return { query, q, setQ, shown, count, onClient, toggle, busy, error, isLoading: query.isLoading };
}

function AssignDevelopersSearch({ a, clientName }: { a: Assign; clientName: string }) {
  return (
    <div className="space-y-2">
      <label className="relative block">
        <MagnifyingGlassIcon aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-4)]" />
        <input
          type="search"
          value={a.q}
          onChange={(e) => a.setQ(e.target.value)}
          placeholder="Search by name or stack"
          aria-label="Search developers"
          className="app-input w-full pl-9"
        />
      </label>
      <p className="text-[11px] uppercase tracking-[0.08em] text-[var(--text-4)]" style={{ fontFamily: MONO }}>
        {a.count} on {clientName} · tick to add, untick to end
      </p>
    </div>
  );
}

function AssignDevelopersRows({ a, clientId }: { a: Assign; clientId: string }) {
  if (a.isLoading) return <p className="px-4 py-8 text-center text-sm text-[var(--text-4)]">Loading developers…</p>;
  if (a.shown.length === 0) {
    return (
      <p className="px-4 py-8 text-center text-sm text-[var(--text-4)]">
        {a.q ? "Nobody matches that." : "No developers with a Foundry login yet. Add them in Staff."}
      </p>
    );
  }
  return (
    <ul className="divide-y divide-[var(--border-3)]">
      {a.shown.map((d) => {
        const on = a.onClient(d);
        const elsewhere = d.currentClients.filter((c) => c.id !== clientId).map((c) => c.name);
        return (
          <li key={d.id}>
            <button
              type="button"
              role="checkbox"
              aria-checked={on}
              disabled={a.busy === d.id}
              onClick={() => a.toggle(d)}
              className="flex min-h-[56px] w-full items-center gap-3 px-4 py-2.5 text-left transition hover:bg-[var(--surface-1)] disabled:opacity-60"
            >
              <Avatar src={d.photoUrl ?? d.avatarUrl} name={d.name} size={36} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[14px] font-medium text-[var(--text-1)]">{d.name}</span>
                <span className="block truncate text-[12px] text-[var(--text-3)]">
                  {d.primaryStack || "Developer"}
                  {elsewhere.length ? ` · also ${elsewhere.join(", ")}` : ""}
                </span>
              </span>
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
  );
}
