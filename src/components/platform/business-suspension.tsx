"use client";

/**
 * Platform console → a business → Overview → Suspension (CLAUDE.md §368): suspend a business, or
 * lift its suspension, each behind a confirm Modal. The server's rule (src/lib/workspace-gate.ts
 * `planSuspension`) refuses Gitwork outright and asks for Demo Co to be confirmed; this component
 * shows the same, so nobody reaches a refusal by surprise.
 *
 * The confirm opens over the business popup, so it is portalled to <body> (the popup's panel
 * clips anything inside it) and takes Escape for itself: without that, one Escape closed both.
 */

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Modal } from "@/components/ui/modal";
import { useSetPlatformSuspension } from "@/hooks/use-platform";
import { SUSPENSION_REASON_MAX } from "@/lib/workspace-gate";
import type { PlatformWorkspace } from "@/lib/platform-types";

function formatDay(iso: string): string {
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

/** The confirm, over the business popup. Escape closes only this. */
function ConfirmOverPopup({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: React.ReactNode }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // Capture on window runs before the popup's document listener, so it never sees this one.
      e.stopPropagation();
      e.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, onClose]);
  if (!open || typeof document === "undefined") return null;
  return createPortal(
    <Modal open onClose={onClose} title={title} panelClassName="w-full max-w-md">
      {children}
    </Modal>,
    document.body,
  );
}

export function BusinessSuspension({ workspace }: { workspace: PlatformWorkspace }) {
  const save = useSetPlatformSuspension();
  const [confirm, setConfirm] = useState<"suspend" | "lift" | null>(null);
  const [reason, setReason] = useState("");
  const [confirmDemo, setConfirmDemo] = useState(false);
  const suspended = Boolean(workspace.suspendedAt);

  if (workspace.isHome) {
    return (
      <section aria-labelledby="platform-suspension-heading" className="space-y-1">
        <h3 id="platform-suspension-heading" className="text-sm font-semibold text-[var(--text-1)]">Suspension</h3>
        <p className="text-[13px] text-[var(--text-3)]">Gitwork&rsquo;s own workspace can&rsquo;t be suspended.</p>
      </section>
    );
  }

  const close = () => {
    setConfirm(null);
    setReason("");
    setConfirmDemo(false);
    save.reset();
  };

  const submit = (suspend: boolean) =>
    save.mutate(
      { id: workspace.id, update: suspend ? { suspend, reason, confirmDemo: workspace.isDemo ? confirmDemo : undefined } : { suspend } },
      { onSuccess: close },
    );

  const trimmed = reason.trim();
  const canSuspend = trimmed.length >= 3 && (!workspace.isDemo || confirmDemo) && !save.isPending;

  return (
    <section aria-labelledby="platform-suspension-heading" className="space-y-3">
      <div>
        <h3 id="platform-suspension-heading" className="text-sm font-semibold text-[var(--danger-500)]">Suspension</h3>
        <p className="mt-0.5 text-[13px] text-[var(--text-3)]">
          A suspended business can&rsquo;t open Foundry, its API keys, MCP, Slack and phone app stop working, and its scheduled
          jobs pause. Nothing is deleted, and lifting it puts everything back.
        </p>
      </div>
      <div className="space-y-3 rounded-[6px] bg-[var(--danger-50)] px-3 py-3">
        {suspended ? (
          <p className="text-sm text-[var(--text-1)]">
            Suspended since {formatDay(workspace.suspendedAt!)}.
            {workspace.suspendedReason ? <span className="block text-[13px] text-[var(--text-2)]">Reason: {workspace.suspendedReason}</span> : null}
          </p>
        ) : (
          <p className="text-sm text-[var(--text-2)]">Not suspended.</p>
        )}
        <div className="flex justify-end">
          {suspended ? (
            <button type="button" className="app-button app-button-secondary app-button-sm" onClick={() => setConfirm("lift")}>
              Lift suspension
            </button>
          ) : (
            <button type="button" className="app-button app-button-danger app-button-sm" onClick={() => setConfirm("suspend")}>
              Suspend business
            </button>
          )}
        </div>
      </div>

      <ConfirmOverPopup open={confirm === "suspend"} onClose={close} title={`Suspend ${workspace.name}?`}>
        <div className="space-y-4 p-5">
          <p className="text-sm leading-6 text-[var(--text-2)]">
            Everyone in {workspace.name} is shut out straight away and sees &ldquo;This business is suspended&rdquo;. Their data
            stays as it is.
          </p>
          <label className="block space-y-1.5">
            <span className="block text-xs font-semibold uppercase tracking-[0.06em] text-[var(--text-4)]">Reason</span>
            <textarea
              className="app-input w-full text-base sm:text-sm"
              rows={3}
              maxLength={SUSPENSION_REASON_MAX}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="For example: unpaid since October, or a terms of use breach"
            />
            <span className="block text-[12px] text-[var(--text-3)]">Only platform admins see this. It goes in the activity log.</span>
          </label>
          {workspace.isDemo ? (
            <label className="flex gap-3 rounded-[6px] border border-amber-200 bg-amber-50 px-3 py-2 text-amber-800">
              <input type="checkbox" className="app-checkbox mt-0.5 shrink-0" checked={confirmDemo} onChange={(e) => setConfirmDemo(e.target.checked)} />
              <span className="text-[13px] leading-snug">This is Demo Co, Gitwork&rsquo;s demo business. I mean to suspend it.</span>
            </label>
          ) : null}
          {save.error ? (
            <p role="alert" className="text-sm text-[var(--danger-500)]">
              {save.error instanceof Error ? save.error.message : "Couldn't suspend this business."}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <button type="button" className="app-button app-button-tertiary app-button-sm" onClick={close}>
              Cancel
            </button>
            <button type="button" className="app-button app-button-danger app-button-sm" disabled={!canSuspend} onClick={() => submit(true)}>
              {save.isPending ? "Suspending…" : "Suspend business"}
            </button>
          </div>
        </div>
      </ConfirmOverPopup>

      <ConfirmOverPopup open={confirm === "lift"} onClose={close} title="Lift the suspension?">
        <div className="space-y-4 p-5">
          <p className="text-sm leading-6 text-[var(--text-2)]">
            Everyone in {workspace.name} can sign in again straight away, and its scheduled jobs start again.
          </p>
          {save.error ? (
            <p role="alert" className="text-sm text-[var(--danger-500)]">
              {save.error instanceof Error ? save.error.message : "Couldn't lift the suspension."}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <button type="button" className="app-button app-button-tertiary app-button-sm" onClick={close}>
              Cancel
            </button>
            <button type="button" className="app-button app-button-primary app-button-sm" disabled={save.isPending} onClick={() => submit(false)}>
              {save.isPending ? "Lifting…" : "Lift suspension"}
            </button>
          </div>
        </div>
      </ConfirmOverPopup>
    </section>
  );
}
