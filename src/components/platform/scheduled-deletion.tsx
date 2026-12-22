"use client";

/**
 * Deleting a business with 30 days' grace (CLAUDE.md §420), on the business's page in Platform:
 * schedule it (the business's address typed to confirm), or restore it before its day and choose
 * how it is billed when it comes back. The typed confirmation is shared with Settings → Privacy &
 * data, where a business's own Super Admin asks for the same thing.
 */

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { deletionDateLabel, DELETION_GRACE_DAYS } from "@/lib/business-rules";
import type { PlatformWorkspace } from "@/lib/platform-types";
import { useRequestBusinessDeletion, useRestoreBusiness, type DeletionRequestResponse } from "@/hooks/use-business";

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : "Something went wrong";
}

/** "Type <slug> to confirm", then a danger button. Nothing happens until it matches. */
export function TypedConfirm({
  open,
  title,
  slug,
  children,
  action,
  pending,
  error,
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: string;
  slug: string;
  children: React.ReactNode;
  action: string;
  pending: boolean;
  error: unknown;
  onConfirm: (typed: string) => void;
  onClose: () => void;
}) {
  const [typed, setTyped] = useState("");
  const matches = typed.trim() === slug;
  const close = () => {
    if (pending) return;
    setTyped("");
    onClose();
  };
  const confirm = () => {
    if (matches && !pending) onConfirm(typed.trim());
  };
  return (
    <Modal open={open} onClose={close} title={title} panelClassName="w-full max-w-md">
      <div className="space-y-4 p-5">
        <div className="space-y-2 text-sm text-[var(--text-1)]">{children}</div>
        <label className="block">
          <span className="widget-data-label mb-1.5 block">Type &ldquo;{slug}&rdquo; to confirm</span>
          <input
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") confirm();
            }}
            className="app-input w-full"
            autoComplete="off"
            spellCheck={false}
            aria-label={`Type ${slug} to confirm`}
          />
        </label>
        {error ? (
          <p role="alert" className="text-[13px] text-[var(--danger-500)]">{errorText(error)}</p>
        ) : null}
        <div className="flex justify-end gap-2 border-t border-[var(--border-2)] pt-3">
          <Button type="button" variant="tertiary" onClick={close} disabled={pending}>
            Cancel
          </Button>
          <Button type="button" variant="danger" onClick={confirm} disabled={!matches} loading={pending}>
            {action}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

/** What a business is told will happen, in both places it can be asked for. */
export function DeletionExplainer({ name }: { name: string }) {
  return (
    <>
      <p>
        <span className="font-semibold">{name}</span> is suspended straight away and deleted for good in {DELETION_GRACE_DAYS} days.
      </p>
      <p className="text-[13px] text-[var(--text-3)]">
        Its subscription is cancelled now. Its owner is emailed a link to download everything, which works until the day it
        goes. Until then Foundry support can restore it.
      </p>
    </>
  );
}

function todayPlus(days: number): string {
  const d = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  return d.toISOString().slice(0, 10);
}

export function ScheduledDeletion({ workspace }: { workspace: PlatformWorkspace }) {
  const request = useRequestBusinessDeletion(workspace.id);
  const restore = useRestoreBusiness(workspace.id);
  const [asking, setAsking] = useState(false);
  const [done, setDone] = useState<DeletionRequestResponse | null>(null);
  const [mode, setMode] = useState<"complimentary" | "trial">("trial");
  const [trialEnds, setTrialEnds] = useState(todayPlus(14));

  if (workspace.isHome) {
    return <p className="text-[13px] text-[var(--text-3)]">Gitwork&rsquo;s own workspace can&rsquo;t be deleted.</p>;
  }
  if (workspace.isDemo) {
    return <p className="text-[13px] text-[var(--text-3)]">Demo Co is reset from its own panel, not deleted.</p>;
  }

  if (workspace.deletionScheduledFor) {
    return (
      <div className="space-y-3">
        <p className="rounded-[6px] border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] leading-snug text-amber-800">
          Scheduled for deletion on {deletionDateLabel(workspace.deletionScheduledFor)}. It is suspended until then.
        </p>
        {done ? (
          <p className="text-[13px] text-[var(--text-3)]">
            {done.emailed ? "The owner has been emailed the export link." : "The owner could not be emailed. Send them the link below."}{" "}
            <a href={done.exportUrl} className="break-all text-[var(--brand-600)] underline">Export link</a>
          </p>
        ) : null}
        <fieldset className="space-y-2">
          <legend className="text-sm font-semibold text-[var(--text-1)]">Restore it</legend>
          <p className="text-[13px] text-[var(--text-3)]">Takes it off the list, lifts the suspension, and bills it as you choose.</p>
          <div className="flex flex-wrap items-center gap-2">
            <select
              required
              className="app-select w-full sm:w-auto"
              aria-label="Billing when restored"
              value={mode}
              onChange={(e) => setMode(e.target.value as "complimentary" | "trial")}
            >
              <option value="trial">Free trial until</option>
              <option value="complimentary">Complimentary</option>
            </select>
            {mode === "trial" ? (
              <input
                type="date"
                className="app-input w-full sm:w-auto"
                aria-label="Trial ends"
                value={trialEnds}
                min={todayPlus(1)}
                onChange={(e) => setTrialEnds(e.target.value)}
              />
            ) : null}
            <Button
              type="button"
              variant="primary"
              size="sm"
              loading={restore.isPending}
              disabled={mode === "trial" && !trialEnds}
              onClick={() =>
                restore.mutate(mode === "trial" ? { mode, trialEndsAt: trialEnds } : { mode }, { onSuccess: () => setDone(null) })
              }
            >
              Restore business
            </Button>
          </div>
          {restore.isError ? <p role="alert" className="text-[13px] text-[var(--danger-500)]">{errorText(restore.error)}</p> : null}
        </fieldset>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <p className="text-[13px] leading-relaxed text-[var(--text-3)]">
        Suspends it now and deletes it in {DELETION_GRACE_DAYS} days, with an export link emailed to its owner. You can restore it
        until then.
      </p>
      <Button type="button" variant="danger" size="sm" onClick={() => setAsking(true)}>
        Schedule deletion
      </Button>
      <TypedConfirm
        open={asking}
        title="Schedule deletion"
        slug={workspace.slug}
        action="Schedule deletion"
        pending={request.isPending}
        error={request.error}
        onClose={() => {
          request.reset();
          setAsking(false);
        }}
        onConfirm={(typed) =>
          request.mutate(typed, {
            onSuccess: (res) => {
              setDone(res);
              setAsking(false);
            },
          })
        }
      >
        <DeletionExplainer name={workspace.name} />
      </TypedConfirm>
    </div>
  );
}
