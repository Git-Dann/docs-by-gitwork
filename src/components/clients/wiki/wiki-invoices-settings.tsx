"use client";

/**
 * The Invoices page's settings (§390) — team only: Admins and HR (`teamSeesInvoices`), checked on the server.
 *
 * The wiki's two-column dialog (the shape the Running costs editor uses): the rail on the left,
 * the thing picked on the right. Pinned at the top, the Drive folder; under it, every person who
 * signs in to this wiki, each with whether they see invoices. Nobody does until they're ticked:
 * a client's developers sign in to the same wiki, and the bills are for whoever pays them.
 *
 * ⚠️ Fixed height (`app-dialog-fixed`), so the panel doesn't resize as the right pane changes
 * between the folder form and a person. The rail and the pane are the only scrollers (§46).
 */

import { useState } from "react";
import { ExclamationTriangleIcon } from "@heroicons/react/24/outline";
import { Modal } from "@/components/ui/modal";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/components/ui/toast";
import { StatusDot } from "@/components/ui/motion/status-dot";
import {
  useSetUpWikiInvoices,
  useSetWikiInvoiceViewer,
  useSwitchOffWikiInvoices,
  useWikiInvoicesSettings,
} from "@/hooks/use-wiki";
import type { WikiInvoicesSettings } from "@/lib/wiki-invoices";

type Pane = { kind: "folder" } | { kind: "user"; id: string };

export function WikiInvoicesSettingsDialog({ slug, onClose }: { slug: string; onClose: () => void }) {
  const settings = useWikiInvoicesSettings(slug);
  const [pane, setPane] = useState<Pane>({ kind: "folder" });

  return (
    <Modal open onClose={onClose} title="INVOICES" panelClassName="app-dialog-fixed w-full max-w-4xl">
      {settings.isPending ? (
        <div className="flex min-h-0 flex-1 items-center justify-center overflow-y-auto p-6 text-[13px] text-[var(--text-4)]">
          Loading…
        </div>
      ) : settings.isError || !settings.data ? (
        <div className="flex min-h-0 flex-1 items-center justify-center overflow-y-auto p-6 text-[13px] text-[var(--text-3)]">
          Settings couldn&apos;t be loaded. Close this and try again.
        </div>
      ) : (
        <SettingsBody slug={slug} data={settings.data} pane={pane} setPane={setPane} onClose={onClose} />
      )}
    </Modal>
  );
}

function SettingsBody({
  slug,
  data,
  pane,
  setPane,
  onClose,
}: {
  slug: string;
  data: WikiInvoicesSettings;
  pane: Pane;
  setPane: (pane: Pane) => void;
  onClose: () => void;
}) {
  const toast = useToast();
  const setUp = useSetUpWikiInvoices(slug);
  const switchOff = useSwitchOffWikiInvoices(slug);
  const setViewer = useSetWikiInvoiceViewer(slug);
  const [folderUrl, setFolderUrl] = useState(data.folderUrl ?? "");
  const [error, setError] = useState<string | null>(null);
  const [confirmOff, setConfirmOff] = useState(false);

  const readerBroken = data.enabled && (!data.reader || !data.reader.ready);
  const seeing = data.users.filter((u) => u.seesInvoices).length;
  const selected = pane.kind === "user" ? data.users.find((u) => u.id === pane.id) ?? null : null;
  const busy = setUp.isPending || switchOff.isPending;

  async function save() {
    setError(null);
    try {
      await setUp.mutateAsync(folderUrl.trim());
      toast.success(data.enabled ? "Folder saved" : "Invoices switched on");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save the folder.");
    }
  }

  async function turnOff() {
    try {
      await switchOff.mutateAsync();
      toast.success("Invoices switched off");
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't switch invoices off.");
    }
  }

  async function toggle(userId: string, next: boolean) {
    try {
      await setViewer.mutateAsync({ userId, seesInvoices: next });
      toast.success(next ? "They can see invoices now" : "Invoices hidden from them");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't change that.");
    }
  }

  const folderStatus = !data.enabled
    ? "NOT SWITCHED ON"
    : readerBroken
      ? "NEEDS ATTENTION"
      : `READ AS ${(data.reader?.name ?? "").toUpperCase()}`;

  return (
    <>
      <div className="grid min-h-0 flex-1 grid-cols-1 grid-rows-[minmax(0,180px)_minmax(0,1fr)] md:grid-cols-[minmax(0,280px)_minmax(0,1fr)] md:grid-rows-[minmax(0,1fr)]">
        {/* ── pick ──────────────────────────────────────────────────────────── */}
        <div className="flex min-h-0 flex-col border-b border-[var(--border-1)] md:border-r md:border-b-0">
          {/* Pinned, not part of the scroller: the folder isn't a person. */}
          <button
            type="button"
            onClick={() => setPane({ kind: "folder" })}
            className={`shrink-0 border-b border-[var(--border-1)] px-3 py-2.5 text-left transition ${
              pane.kind === "folder"
                ? "bg-[var(--brand-50)] text-[var(--text-1)]"
                : "text-[var(--text-2)] hover:bg-[var(--surface-1)]"
            }`}
          >
            <span className="block truncate text-[14px]">Drive folder</span>
            <span className="widget-data-label mt-0.5 flex items-center gap-1.5 text-[10px] text-[var(--text-4)]">
              <StatusDot tone={!data.enabled ? "neutral" : readerBroken ? "warning" : "success"} size="xs" />
              <span className="truncate">{folderStatus}</span>
            </span>
          </button>

          <div className="min-h-0 flex-1 space-y-1 overflow-y-auto p-3">
            <p className="widget-data-label px-1 pb-1 text-[10px] text-[var(--text-4)]">
              Who sees invoices · {seeing} of {data.users.length}
            </p>
            {data.users.length === 0 ? (
              <p className="px-1 py-2 text-[13px] leading-5 text-[var(--text-4)]">
                Nobody signs in to this wiki yet. Add people in the wiki&apos;s Settings, then tick who sees invoices here.
              </p>
            ) : (
              data.users.map((user) => {
                const active = pane.kind === "user" && pane.id === user.id;
                return (
                  <button
                    key={user.id}
                    type="button"
                    onClick={() => setPane({ kind: "user", id: user.id })}
                    aria-current={active ? "true" : undefined}
                    className={`block w-full rounded-[6px] px-3 py-2 text-left transition ${
                      active ? "bg-[var(--brand-50)] text-[var(--text-1)]" : "text-[var(--text-2)] hover:bg-[var(--surface-1)]"
                    }`}
                  >
                    <span className="block truncate text-[14px]" title={user.email}>
                      {user.name?.trim() || user.email}
                    </span>
                    <span className="widget-data-label mt-0.5 flex items-center gap-1.5 text-[10px] text-[var(--text-4)]">
                      <StatusDot tone={user.seesInvoices ? "success" : "neutral"} size="xs" />
                      {user.seesInvoices ? "SEES INVOICES" : "HIDDEN"}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* ── inspect ───────────────────────────────────────────────────────── */}
        {pane.kind === "folder" ? (
          <div className="min-h-0 space-y-4 overflow-y-auto p-5">
            <p className="text-[14px] leading-6 text-[var(--text-2)]">
              The invoices come from one Google Drive folder, and its subfolders. A file&apos;s name gives its number,
              date and amount where it has them, for example <span style={{ whiteSpace: "nowrap" }}>INV-0042 2026-11-30 £4,500.pdf</span>.
            </p>
            {readerBroken ? (
              <div className="flex items-start gap-2.5 rounded-[8px] border border-[var(--warning-500)] bg-[var(--warning-50)] px-4 py-3 text-[13px] leading-5 text-[var(--text-1)]">
                <ExclamationTriangleIcon className="mt-0.5 h-4 w-4 shrink-0 text-[var(--warning-text)]" />
                <span>
                  {data.reader
                    ? `${data.reader.name}'s Google sign-in no longer works for Foundry, so nobody can see these invoices.`
                    : "Nobody's Google account is reading this folder."}{" "}
                  Save it again to read it as yourself.
                </span>
              </div>
            ) : null}
            <label className="block">
              <span className="app-field-label">Folder link</span>
              <input
                className="app-input"
                type="url"
                inputMode="url"
                placeholder="https://drive.google.com/drive/folders/…"
                value={folderUrl}
                onChange={(e) => setFolderUrl(e.target.value)}
              />
              <span className="mt-1 block text-[12px] leading-5 text-[var(--text-4)]">
                Read with your Google account, for the team and the client alike. It has to be outside the client&apos;s
                project folder, which Resources and Dispatch already read.
              </span>
            </label>
            {error ? <p className="text-[13px] text-[var(--danger-500)]">{error}</p> : null}
            <div className="rounded-[8px] border border-[var(--border-2)] px-4 py-3 text-[13px] leading-5 text-[var(--text-3)]">
              Inside Foundry, only Admins and people who can see client financials, such as HR, open this page. Clients see it only when
              they sign in, and only the people ticked on the left. A share link on its own never opens it.
            </div>
          </div>
        ) : selected ? (
          <div className="min-h-0 space-y-4 overflow-y-auto p-5">
            <div>
              <p className="text-[15px] font-semibold text-[var(--text-1)]">{selected.name?.trim() || selected.email}</p>
              <p className="text-[13px] text-[var(--text-3)]">{selected.email}</p>
            </div>
            <div className="flex items-start justify-between gap-4 rounded-[8px] border border-[var(--border-2)] px-4 py-3">
              <span className="min-w-0">
                <span className="block text-[14px] text-[var(--text-1)]">Sees invoices</span>
                <span className="block text-[12px] leading-5 text-[var(--text-4)]">
                  When they sign in to the wiki, Invoices is in their menu.
                </span>
              </span>
              <Switch
                checked={selected.seesInvoices}
                onChange={(next) => void toggle(selected.id, next)}
                label={`${selected.name?.trim() || selected.email} sees invoices`}
                disabled={setViewer.isPending}
              />
            </div>
            {!data.enabled ? (
              <p className="text-[12px] leading-5 text-[var(--text-4)]">
                Invoices aren&apos;t switched on yet, so nobody sees them until the folder is saved.
              </p>
            ) : null}
          </div>
        ) : (
          <div className="min-h-0 overflow-y-auto p-5 text-[13px] text-[var(--text-4)]">That person no longer signs in to this wiki.</div>
        )}
      </div>

      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-[var(--border-1)] px-5 py-3">
        <div>
          {data.enabled && pane.kind === "folder" ? (
            confirmOff ? (
              <span className="flex flex-wrap items-center gap-2 text-[13px] text-[var(--text-2)]">
                Hide invoices from everyone?
                <button type="button" className="app-button app-button-danger app-button-xs" onClick={() => void turnOff()} disabled={busy}>
                  {switchOff.isPending ? "Switching off…" : "Switch off"}
                </button>
                <button type="button" className="app-button app-button-tertiary app-button-xs" onClick={() => setConfirmOff(false)}>
                  Keep
                </button>
              </span>
            ) : (
              <button
                type="button"
                className="app-button app-button-hyperlink app-button-xs text-[var(--danger-500)]"
                onClick={() => setConfirmOff(true)}
              >
                Switch off invoices
              </button>
            )
          ) : null}
        </div>
        <div className="flex gap-2">
          <button type="button" className="app-button app-button-secondary app-button-xs" onClick={onClose}>
            {pane.kind === "folder" ? "Cancel" : "Done"}
          </button>
          {pane.kind === "folder" ? (
            <button
              type="button"
              className="app-button app-button-primary app-button-xs"
              onClick={() => void save()}
              disabled={busy || folderUrl.trim().length === 0}
            >
              {setUp.isPending ? "Checking the folder…" : data.enabled ? "Save" : "Save and switch on"}
            </button>
          ) : null}
        </div>
      </div>
    </>
  );
}
