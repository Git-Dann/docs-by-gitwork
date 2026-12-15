"use client";

/**
 * Demo Co (§361): Gitwork's own demo business, made, opened and reset from the Platform console.
 * Opening it switches business the same way the sidebar's switcher does, which also lists it once
 * you're a member.
 */

import { useState } from "react";
import { useSession } from "next-auth/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api";
import { Modal } from "@/components/ui/modal";
import type { DemoWorkspaceStatus } from "@/lib/demo-workspace-data";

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
    </div>
  );
}
