"use client";

/**
 * Demo Co (§366): Gitwork's own demo business, made, opened and reset from the Platform console.
 * Opening it switches business the same way the sidebar's switcher does, which also lists it once
 * you're a member.
 */

import { useState } from "react";
import { useSession } from "next-auth/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api";
import { Modal } from "@/components/ui/modal";
import type { DemoWorkspaceStatus } from "@/lib/demo-workspace-data";
import type { DemoLeftoverPreview } from "@/server/platform/demo-cleanup";

const KEY = ["platform", "demo-workspace"] as const;

export function DemoWorkspacePanelBody() {
  const qc = useQueryClient();
  const { update } = useSession();
  const [confirmReset, setConfirmReset] = useState(false);
  const [opening, setOpening] = useState(false);
  const status = useQuery({
    queryKey: KEY,
    queryFn: () => apiFetch<DemoWorkspaceStatus>("/api/platform/demo-workspace"),
  });
  const make = useMutation({
    mutationFn: (reset: boolean) =>
      apiFetch<DemoWorkspaceStatus>("/api/platform/demo-workspace", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(reset ? { reset: true } : {}),
      }),
    onSuccess: (data) => {
      qc.setQueryData(KEY, data);
      // The sidebar switcher lists businesses you're in; Demo Co is one now.
      void qc.invalidateQueries({ queryKey: ["account", "workspaces"] });
      void qc.invalidateQueries({ queryKey: ["platform"] });
      setConfirmReset(false);
    },
  });

  async function open(id: string) {
    setOpening(true);
    await update({ workspaceId: id });
    // A full load, so every cached query is read again for the new business.
    window.location.assign("/app");
  }

  const s = status.data;
  return (
    <div className="space-y-3">
      <p className="text-sm leading-6 text-[var(--text-2)]">
        A business inside the real app, seeded with invented clients, leads, tasks, calls, a Pulse scan, a Study and DevSignal
        candidates. Every page is the live code. It has no Slack, Google or GitHub connection, every address is on an
        <code className="mx-1">.example</code> domain, and it may use Gitwork&apos;s AI keys so Dispatch can be shown.
      </p>
      {status.isPending ? (
        <p className="text-sm text-[var(--text-3)]">Checking…</p>
      ) : status.isError ? (
        <p role="alert" className="text-sm text-[var(--danger-500)]">
          {(status.error as Error).message}
        </p>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          {!s?.exists || !s.member ? (
            <button
              type="button"
              className="app-button app-button-primary app-button-sm"
              disabled={make.isPending}
              onClick={() => make.mutate(false)}
            >
              {make.isPending ? "Setting it up…" : s?.exists ? "Join Demo Co" : "Make Demo Co"}
            </button>
          ) : null}
          {s?.exists && s.member && s.id ? (
            <button type="button" className="app-button app-button-primary app-button-sm" disabled={opening} onClick={() => open(s.id!)}>
              {opening ? "Opening…" : "Open Demo Co"}
            </button>
          ) : null}
          {s?.exists ? (
            <button
              type="button"
              className="app-button app-button-tertiary app-button-sm"
              disabled={make.isPending}
              onClick={() => setConfirmReset(true)}
            >
              Reset
            </button>
          ) : null}
        </div>
      )}
      {make.isError ? (
        <p role="alert" className="text-sm text-[var(--danger-500)]">
          {(make.error as Error).message}
        </p>
      ) : null}

      <Modal open={confirmReset} onClose={() => setConfirmReset(false)} title="Reset Demo Co?" panelClassName="w-full max-w-md">
        <div className="space-y-4 p-5">
          <p className="text-sm leading-6 text-[var(--text-2)]">
            Everything in Demo Co is deleted, including anything added during a demo, and it&apos;s made again from the seed. Other
            members are removed; you&apos;re added back. No other business is touched.
          </p>
          <div className="flex justify-end gap-2">
            <button type="button" className="app-button app-button-tertiary app-button-sm" onClick={() => setConfirmReset(false)}>
              Cancel
            </button>
            <button
              type="button"
              className="app-button app-button-danger app-button-sm"
              disabled={make.isPending}
              onClick={() => make.mutate(true)}
            >
              {make.isPending ? "Resetting…" : "Reset Demo Co"}
            </button>
          </div>
        </div>
      </Modal>

      <DemoLeftovers />
    </div>
  );
}

const LEFTOVERS_KEY = ["platform", "demo-workspace", "leftovers"] as const;

/**
 * Old demo data in real businesses (§367). Before Demo Co, the demo seed routes wrote into
 * Gitwork's own workspace. This looks for those rows by the seeds' exact names, shows what it
 * found, and removes exactly that once confirmed. Demo Co is never searched.
 */
function DemoLeftovers() {
  const qc = useQueryClient();
  const [looked, setLooked] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [removed, setRemoved] = useState<DemoLeftoverPreview | null>(null);
  const preview = useQuery({
    queryKey: LEFTOVERS_KEY,
    queryFn: () => apiFetch<DemoLeftoverPreview>("/api/platform/demo-workspace/leftovers"),
    enabled: looked,
  });
  const remove = useMutation({
    mutationFn: (key: string) =>
      apiFetch<{ removed: DemoLeftoverPreview }>("/api/platform/demo-workspace/leftovers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key }),
      }),
    onSuccess: (data) => {
      setRemoved(data.removed);
      setConfirming(false);
      void qc.invalidateQueries({ queryKey: LEFTOVERS_KEY });
      void qc.invalidateQueries({ queryKey: ["platform"] });
    },
    // The rows changed since the preview: show the new ones, so the next confirm is of them.
    onError: () => void qc.invalidateQueries({ queryKey: LEFTOVERS_KEY }),
  });

  const p = preview.data;
  return (
    <div className="space-y-3 border-t border-[var(--border-2)] pt-4">
      <div>
        <h3 className="text-sm font-semibold text-[var(--text-1)]">Old demo data in other businesses</h3>
        <p className="mt-1 text-sm leading-6 text-[var(--text-2)]">
          Before Demo Co, the demo seeds wrote into Gitwork&apos;s own workspace, where Money, Dispatch and the weekly emails
          read them as real. This finds what they wrote by the seeds&apos; exact names and shows it first. Demo Co isn&apos;t
          searched.
        </p>
      </div>

      {!looked ? (
        <button type="button" className="app-button app-button-secondary app-button-sm" onClick={() => setLooked(true)}>
          Look for old demo data
        </button>
      ) : preview.isPending ? (
        <p className="text-sm text-[var(--text-3)]">Looking…</p>
      ) : preview.isError ? (
        <p role="alert" className="text-sm text-[var(--danger-500)]">
          {(preview.error as Error).message}
        </p>
      ) : p && p.total === 0 ? (
        <p className="text-sm text-[var(--text-2)]">
          {removed ? `Removed ${removed.total} record${removed.total === 1 ? "" : "s"}. ` : ""}
          Nothing left: no business outside Demo Co holds any demo seed data.
        </p>
      ) : p ? (
        <div className="space-y-3">
          <LeftoverSummary preview={p} />
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="app-button app-button-danger app-button-sm" onClick={() => setConfirming(true)}>
              Remove these
            </button>
            <button
              type="button"
              className="app-button app-button-tertiary app-button-sm"
              disabled={preview.isFetching}
              onClick={() => void preview.refetch()}
            >
              {preview.isFetching ? "Looking…" : "Look again"}
            </button>
          </div>
        </div>
      ) : null}

      {remove.isError ? (
        <p role="alert" className="text-sm text-[var(--danger-500)]">
          {(remove.error as Error).message}
        </p>
      ) : null}

      <Modal open={confirming && Boolean(p)} onClose={() => setConfirming(false)} title="Remove the old demo data?" panelClassName="w-full max-w-lg">
        {p ? (
          <div className="space-y-4 p-5">
            <p className="text-sm leading-6 text-[var(--text-2)]">
              These {p.total} record{p.total === 1 ? "" : "s"} are deleted for good, with what hangs off them (a scan&apos;s checks, a
              candidate&apos;s assessments, a document&apos;s sections). Only these: if anything has changed since you looked, nothing is
              removed. Each business gets an entry in its audit log.
            </p>
            <LeftoverSummary preview={p} />
            <div className="flex justify-end gap-2">
              <button type="button" className="app-button app-button-tertiary app-button-sm" onClick={() => setConfirming(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="app-button app-button-danger app-button-sm"
                disabled={remove.isPending}
                onClick={() => remove.mutate(p.key)}
              >
                {remove.isPending ? "Removing…" : `Remove ${p.total} record${p.total === 1 ? "" : "s"}`}
              </button>
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}

/** What was found: each kind with its count and names, then which businesses hold it. */
function LeftoverSummary({ preview }: { preview: DemoLeftoverPreview }) {
  return (
    <div className="space-y-3">
      <ul className="divide-y divide-[var(--border-2)] rounded-[8px] border border-[var(--border-2)]">
        {preview.kinds.map((k) => (
          <li key={k.kind} className="px-3 py-2">
            <p className="flex items-baseline justify-between gap-3 text-sm">
              <span className="min-w-0 font-medium text-[var(--text-1)]">{k.label}</span>
              <span className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--text-3)]">{k.count}</span>
            </p>
            <p className="mt-0.5 break-words text-[12px] leading-5 text-[var(--text-3)]">{k.names.join(", ")}</p>
          </li>
        ))}
      </ul>
      <p className="text-[12px] leading-5 text-[var(--text-3)]">
        In {preview.workspaces.map((w) => `${w.name} (${w.count})`).join(", ")}.
      </p>
    </div>
  );
}
