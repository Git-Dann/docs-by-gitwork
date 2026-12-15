"use client";

/**
 * Platform console → a business → Data (CLAUDE.md §369): download everything the business holds
 * as a zip, and delete the business for good.
 *
 * Deleting is the most dangerous action in Foundry, so the server decides whether it may happen
 * (never Gitwork, never Demo Co, suspended first once suspension exists, and only after an export
 * from the last 24 hours) and this panel only shows its answer. The slug has to be typed in a
 * Modal before the button does anything. Its own queries here rather than in use-platform.ts.
 */

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { buttonStyles } from "@/components/ui/button-styles";
import { Modal } from "@/components/ui/modal";
import { apiFetch } from "@/lib/api";
import { formatRelative } from "@/lib/format";
import type { PlatformWorkspace } from "@/lib/platform-types";
import type { DeletePreflight } from "@/server/platform/workspace-data";

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : "Something went wrong";
}

export function BusinessData({ workspace, onDeleted }: { workspace: PlatformWorkspace; onDeleted: () => void }) {
  const base = `/api/platform/workspaces/${encodeURIComponent(workspace.id)}`;
  const preflight = useQuery({
    queryKey: ["platform", "workspace", workspace.id, "delete-preflight"],
    queryFn: async () => (await apiFetch<{ preflight: DeletePreflight }>(`${base}/delete`)).preflight,
    enabled: !workspace.isHome,
  });
  const [confirming, setConfirming] = useState(false);
  const pre = preflight.data;

  return (
    <div className="space-y-6">
      <section className="space-y-2">
        <h3 className="text-sm font-semibold text-[var(--text-1)]">Export</h3>
        <p className="text-[13px] leading-relaxed text-[var(--text-3)]">
          A zip of every record the business holds, one file a table, with its stored files (Press documents, receipts)
          alongside. Keys, tokens, passwords and bank details are left out. Large businesses take a few minutes.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <a href={`${base}/export`} download className={buttonStyles({ variant: "secondary", size: "sm" })}>
            Download export
          </a>
          {!workspace.isHome ? (
            <Button type="button" variant="tertiary" size="sm" onClick={() => void preflight.refetch()} loading={preflight.isFetching}>
              Check again
            </Button>
          ) : null}
        </div>
        {pre?.lastExportAt ? (
          <p className="text-[12px] text-[var(--text-4)]">Last export {formatRelative(pre.lastExportAt)}.</p>
        ) : null}
      </section>

      <section className="space-y-2 border-t border-[var(--border-2)] pt-5">
        <h3 className="text-sm font-semibold text-[var(--danger-500)]">Delete business</h3>
        {workspace.isHome ? (
          <p className="text-[13px] text-[var(--text-3)]">Gitwork&rsquo;s own workspace can&rsquo;t be deleted.</p>
        ) : preflight.isPending ? (
          <p className="text-[13px] text-[var(--text-3)]">Loading…</p>
        ) : preflight.isError ? (
          <p role="alert" className="text-[13px] text-[var(--danger-500)]">{errorText(preflight.error)}</p>
        ) : pre ? (
          <>
            <p className="text-[13px] leading-relaxed text-[var(--text-3)]">
              Removes the business and its {pre.totalRows.toLocaleString("en-GB")} records in one go. People keep their
              accounts and any other businesses they belong to. It can&rsquo;t be undone, and the record of it is kept in
              Gitwork&rsquo;s activity.
            </p>
            {pre.blocked ? (
              <p className="rounded-[6px] border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] leading-snug text-amber-800">
                {pre.blocked}
              </p>
            ) : null}
            <Button type="button" variant="danger" size="sm" disabled={Boolean(pre.blocked)} onClick={() => setConfirming(true)}>
              Delete business
            </Button>
          </>
        ) : null}
      </section>

      {pre && !pre.blocked ? (
        <ConfirmDelete open={confirming} preflight={pre} base={base} onClose={() => setConfirming(false)} onDeleted={onDeleted} />
      ) : null}
    </div>
  );
}

function ConfirmDelete({
  open,
  preflight,
  base,
  onClose,
  onDeleted,
}: {
  open: boolean;
  preflight: DeletePreflight;
  base: string;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const qc = useQueryClient();
  const [typed, setTyped] = useState("");
  const slug = preflight.workspace.slug;
  const matches = typed.trim() === slug;
  const remove = useMutation({
    mutationFn: () =>
      apiFetch<{ deleted: Record<string, number> }>(`${base}/delete`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ confirmSlug: typed.trim() }),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["platform"] });
      onClose();
      onDeleted();
    },
  });

  function close() {
    if (remove.isPending) return;
    setTyped("");
    remove.reset();
    onClose();
  }

  function confirm() {
    if (matches && !remove.isPending) remove.mutate();
  }

  return (
    <Modal open={open} onClose={close} title="Delete business" panelClassName="w-full max-w-md">
      <div className="space-y-4 p-5">
        <p className="text-sm text-[var(--text-1)]">
          This deletes <span className="font-semibold">{preflight.workspace.name}</span> and{" "}
          {preflight.totalRows.toLocaleString("en-GB")} records for good. It can&rsquo;t be undone.
        </p>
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
        {remove.isError ? (
          <p role="alert" className="text-[13px] text-[var(--danger-500)]">{errorText(remove.error)}</p>
        ) : null}
        <div className="flex justify-end gap-2 border-t border-[var(--border-2)] pt-3">
          <Button type="button" variant="tertiary" onClick={close} disabled={remove.isPending}>
            Cancel
          </Button>
          <Button type="button" variant="danger" onClick={confirm} disabled={!matches} loading={remove.isPending}>
            Delete business
          </Button>
        </div>
      </div>
    </Modal>
  );
}
