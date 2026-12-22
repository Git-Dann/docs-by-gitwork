"use client";

/**
 * The platform admins' queue of data-protection requests (CLAUDE.md §425), at /app/platform/privacy.
 *
 * Open requests first, by due date, overdue ones marked in red. A request opens in a dialog: what
 * the person asked, whether there is an account, a status and notes, and for a deletion request
 * "Erase this person" (src/server/privacy/erasure.ts says exactly what it does). How to work each
 * kind of request is in docs/legal/internal/dsar-procedure.md.
 */

import { useState } from "react";
import { cn } from "@/lib/format";
import {
  KIND_LABELS,
  PRIVACY_REQUEST_KINDS,
  PRIVACY_REQUEST_STATUSES,
  SOURCE_LABELS,
  STATUS_LABELS,
  isClosedStatus,
  isOverdue,
  type PrivacyRequestKind,
  type PrivacyRequestRow,
  type PrivacyRequestStatus,
} from "@/lib/privacy-requests";
import { useErasePerson, useLogPrivacyRequest, usePlatformPrivacyRequests, useUpdatePrivacyRequest } from "@/hooks/use-platform-privacy";
import { Modal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";

function day(iso: string): string {
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

function StatusChip({ row }: { row: PrivacyRequestRow }) {
  const overdue = isOverdue(row);
  const tone = overdue
    ? "border-red-200 bg-red-50 text-red-700"
    : isClosedStatus(row.status)
      ? "border-slate-300 bg-slate-100 text-slate-600"
      : "border-amber-200 bg-amber-50 text-amber-700";
  return (
    <span className={cn("inline-flex shrink-0 items-center whitespace-nowrap rounded-[4px] border px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide", tone)}>
      {overdue ? "Overdue" : STATUS_LABELS[row.status]}
    </span>
  );
}

export function PrivacyQueue() {
  const [status, setStatus] = useState<"open" | "all">("open");
  const [openId, setOpenId] = useState<string | null>(null);
  const [logging, setLogging] = useState(false);
  const list = usePlatformPrivacyRequests(status);
  const rows = list.data ?? [];
  const overdue = rows.filter((r) => isOverdue(r)).length;
  const open = rows.find((r) => r.id === openId) ?? null;

  return (
    <section className="widget-card">
      <div className="widget-header">
        <span className="widget-header__label min-w-0 truncate" title="Privacy requests">
          <span className="widget-header__label--number">01</span>
          <span className="mx-1.5 text-[var(--text-4)]">{"//"}</span>
          Privacy requests
        </span>
        {list.data ? (
          <span className="widget-header__status">
            {overdue ? `${overdue} overdue` : `${rows.filter((r) => !isClosedStatus(r.status)).length} open`}
          </span>
        ) : null}
      </div>
      <div className="widget-body space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <div role="group" aria-label="Which requests" className="inline-flex rounded-[6px] border border-[var(--border-2)] p-0.5">
            {(["open", "all"] as const).map((s) => (
              <button
                key={s}
                type="button"
                aria-pressed={status === s}
                onClick={() => setStatus(s)}
                className={cn(
                  "rounded-[4px] px-3 py-1 text-[13px]",
                  status === s ? "bg-[var(--surface-brand-soft)] font-medium text-[var(--text-1)]" : "text-[var(--text-3)] hover:text-[var(--text-1)]",
                )}
              >
                {s === "open" ? "Still to do" : "All"}
              </button>
            ))}
          </div>
          <button type="button" className="app-button app-button-secondary app-button-sm sm:ml-auto" onClick={() => setLogging(true)}>
            Log an emailed request
          </button>
        </div>

        {list.isPending ? (
          <p className="text-sm text-[var(--text-3)]">Loading…</p>
        ) : list.isError ? (
          <p role="alert" className="text-sm text-[var(--danger-500)]">
            Could not load requests.
          </p>
        ) : rows.length === 0 ? (
          <p className="text-sm text-[var(--text-3)]">{status === "open" ? "Nothing waiting. Every request has been answered." : "No requests yet."}</p>
        ) : (
          <div className="overflow-x-auto">
            <div className="app-table-shell min-w-[720px]">
              <table className="app-table">
                <thead>
                  <tr>
                    <th className="w-[120px]">Due</th>
                    <th>Person</th>
                    <th className="w-[170px]">Asked for</th>
                    <th className="w-[150px]">From</th>
                    <th className="w-[120px]">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr
                      key={r.id}
                      className={cn("cursor-pointer", isOverdue(r) && "bg-red-50/60")}
                      onClick={() => setOpenId(r.id)}
                    >
                      <td className="font-mono text-[12px] text-[var(--text-2)]">{isClosedStatus(r.status) ? "Closed" : day(r.dueAt)}</td>
                      <td className="min-w-0">
                        <button type="button" className="text-left font-medium text-[var(--text-1)] hover:underline" onClick={() => setOpenId(r.id)}>
                          {r.email}
                        </button>
                        {r.workspaceName ? <span className="block text-[12px] text-[var(--text-3)]">{r.workspaceName}</span> : null}
                      </td>
                      <td className="text-[var(--text-2)]">{KIND_LABELS[r.kind] ?? r.kind}</td>
                      <td className="text-[var(--text-3)]">{SOURCE_LABELS[r.source] ?? r.source}</td>
                      <td>
                        <StatusChip row={r} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {open ? <RequestDialog key={open.id} row={open} onClose={() => setOpenId(null)} /> : null}
      <LogDialog open={logging} onClose={() => setLogging(false)} />
    </section>
  );
}

function RequestDialog({ row, onClose }: { row: PrivacyRequestRow; onClose: () => void }) {
  const update = useUpdatePrivacyRequest();
  const erase = useErasePerson();
  const { success, error } = useToast();
  const [status, setStatus] = useState<PrivacyRequestStatus>(row.status);
  const [notes, setNotes] = useState(row.resolution ?? "");
  const [confirmEmail, setConfirmEmail] = useState("");
  const dirty = status !== row.status || notes !== (row.resolution ?? "");

  async function save() {
    try {
      await update.mutateAsync({ id: row.id, status, resolution: notes });
      success("Request updated");
      onClose();
    } catch (e) {
      error("Couldn't save", e instanceof Error ? e.message : undefined);
    }
  }

  async function doErase() {
    try {
      const r = await erase.mutateAsync({ id: row.id, confirmEmail });
      success("Person erased", `${r.membershipsRemoved} membership${r.membershipsRemoved === 1 ? "" : "s"} removed.`);
      onClose();
    } catch (e) {
      error("Couldn't erase", e instanceof Error ? e.message : undefined);
    }
  }

  const canErase = row.kind === "DELETE" && row.accountExists && !row.accountErased;

  return (
    <Modal open onClose={onClose} title={KIND_LABELS[row.kind] ?? "Request"} panelClassName="flex h-[80vh] max-h-[680px] min-h-[min(460px,80vh)] w-full max-w-xl flex-col">
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5 text-sm">
        <dl className="grid grid-cols-[110px_minmax(0,1fr)] gap-x-3 gap-y-1.5">
          <dt className="text-[var(--text-4)]">Email</dt>
          <dd className="break-all text-[var(--text-1)]">{row.email}</dd>
          <dt className="text-[var(--text-4)]">Business</dt>
          <dd className="text-[var(--text-2)]">{row.workspaceName ?? "None given"}</dd>
          <dt className="text-[var(--text-4)]">Account</dt>
          <dd className="text-[var(--text-2)]">{row.accountErased ? "Erased" : row.accountExists ? "Has a Foundry account" : "No account with this email"}</dd>
          <dt className="text-[var(--text-4)]">From</dt>
          <dd className="text-[var(--text-2)]">{SOURCE_LABELS[row.source]}</dd>
          <dt className="text-[var(--text-4)]">Asked</dt>
          <dd className="text-[var(--text-2)]">{day(row.createdAt)}</dd>
          <dt className="text-[var(--text-4)]">Due</dt>
          <dd className={cn(isOverdue(row) ? "font-semibold text-[var(--danger-500)]" : "text-[var(--text-2)]")}>
            {day(row.dueAt)}
            {isOverdue(row) ? " (overdue)" : ""}
          </dd>
        </dl>

        {row.details ? <p className="whitespace-pre-wrap rounded-[6px] bg-[var(--surface-1)] p-3 text-[var(--text-2)]">{row.details}</p> : null}

        <p className="text-[13px] text-[var(--text-3)]">
          Check it&rsquo;s them before acting: reply to this email address from Foundry&rsquo;s own mailbox and wait for an
          answer (docs/legal/internal/dsar-procedure.md).
        </p>

        <label className="block space-y-1.5">
          <span className="text-xs font-semibold text-[var(--text-3)]">Status</span>
          <select className="app-select w-full" value={status} onChange={(e) => setStatus(e.target.value as PrivacyRequestStatus)}>
            {PRIVACY_REQUEST_STATUSES.map((s) => (
              <option key={s} value={s}>
                {STATUS_LABELS[s]}
              </option>
            ))}
          </select>
        </label>
        <label className="block space-y-1.5">
          <span className="text-xs font-semibold text-[var(--text-3)]">Notes: what was done, or why it was refused</span>
          <textarea rows={4} maxLength={8000} value={notes} onChange={(e) => setNotes(e.target.value)} className="app-input w-full px-3 py-2" />
        </label>

        {canErase ? (
          <div className="space-y-2 rounded-[10px] border border-[var(--danger-200)] bg-[var(--danger-50)] p-4">
            <p className="font-semibold text-[var(--text-1)]">Erase this person</p>
            <p className="text-[13px] text-[var(--text-2)]">
              Removes their memberships, sign-in, tokens and private items, and renames them &ldquo;Former user&rdquo; with an
              email that can&rsquo;t receive mail. Records their businesses own stay with those businesses. It can&rsquo;t be
              undone. Refused for Gitwork staff, platform admins, and a business&rsquo;s only Super Admin.
            </p>
            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-[var(--text-3)]">Type {row.email} to confirm</span>
              <input value={confirmEmail} onChange={(e) => setConfirmEmail(e.target.value)} className="app-input w-full" autoComplete="off" />
            </label>
            <button
              type="button"
              className="app-button app-button-danger app-button-md"
              disabled={erase.isPending || confirmEmail.trim().toLowerCase() !== row.email.toLowerCase()}
              onClick={() => void doErase()}
            >
              {erase.isPending ? "Erasing…" : "Erase this person"}
            </button>
          </div>
        ) : null}
      </div>
      <div className="flex shrink-0 flex-col-reverse gap-2 border-t border-[var(--border-1)] p-4 sm:flex-row sm:justify-end">
        <button type="button" className="app-button app-button-secondary app-button-md" onClick={onClose}>
          Close
        </button>
        <button type="button" className="app-button app-button-primary app-button-md" disabled={!dirty || update.isPending} onClick={() => void save()}>
          {update.isPending ? "Saving…" : "Save"}
        </button>
      </div>
    </Modal>
  );
}

function LogDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const log = useLogPrivacyRequest();
  const { success, error } = useToast();
  const [email, setEmail] = useState("");
  const [kind, setKind] = useState<PrivacyRequestKind>("ACCESS");
  const [details, setDetails] = useState("");
  const [received, setReceived] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    try {
      await log.mutateAsync({
        email,
        kind,
        ...(details.trim() ? { details: details.trim() } : {}),
        ...(received ? { receivedAt: new Date(`${received}T12:00:00Z`).toISOString() } : {}),
      });
      success("Request logged");
      setEmail("");
      setDetails("");
      setReceived("");
      onClose();
    } catch (err) {
      error("Couldn't log it", err instanceof Error ? err.message : undefined);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="Log an emailed request" panelClassName="w-full max-w-md">
      <form onSubmit={submit} className="space-y-3 p-5 text-sm">
        <label className="block space-y-1.5">
          <span className="text-xs font-semibold text-[var(--text-3)]">Their email</span>
          <input type="email" required maxLength={320} value={email} onChange={(e) => setEmail(e.target.value)} className="app-input w-full" />
        </label>
        <label className="block space-y-1.5">
          <span className="text-xs font-semibold text-[var(--text-3)]">What they asked for</span>
          <select className="app-select w-full" value={kind} onChange={(e) => setKind(e.target.value as PrivacyRequestKind)}>
            {PRIVACY_REQUEST_KINDS.map((k) => (
              <option key={k} value={k}>
                {KIND_LABELS[k]}
              </option>
            ))}
          </select>
        </label>
        <label className="block space-y-1.5">
          <span className="text-xs font-semibold text-[var(--text-3)]">Received on (the month runs from here)</span>
          <input type="date" value={received} onChange={(e) => setReceived(e.target.value)} className="app-input w-full" />
        </label>
        <label className="block space-y-1.5">
          <span className="text-xs font-semibold text-[var(--text-3)]">Details</span>
          <textarea rows={3} maxLength={4000} value={details} onChange={(e) => setDetails(e.target.value)} className="app-input w-full px-3 py-2" />
        </label>
        <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
          <button type="button" className="app-button app-button-secondary app-button-md" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="app-button app-button-primary app-button-md" disabled={log.isPending}>
            {log.isPending ? "Logging…" : "Log request"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
