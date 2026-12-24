"use client";

/**
 * Press → Send for signature (§344). The document's own DocuSeal fields decide who signs: Insert →
 * Signature writes them, this dialog saves the editor, asks the server which roles the saved file
 * carries, and takes a name and email for each. Each signer gets a /sign link to send; DocuSeal
 * does the signing.
 */

import { useState } from "react";
import { PencilSquareIcon } from "@heroicons/react/24/outline";

import { Modal } from "@/components/ui/modal";

const BTN =
  "inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-[var(--border-2)] bg-[var(--surface-0)] px-2.5 text-[12.5px] font-semibold text-[var(--text-2)] transition hover:border-[var(--brand-600)] hover:text-[var(--text-1)] disabled:opacity-60";

type Role = { role: string; name: string; email: string };
type SentSigner = { role: string; name: string; email: string; status: string; signUrl: string };
type SentRequest = { id: string; status: string; sentAt: string | null; signers: SentSigner[] };

const STATUS: Record<string, string> = { SENT: "Out for signature", COMPLETED: "Signed by everyone", DECLINED: "Declined" };
const SIGNER: Record<string, string> = { PENDING: "Waiting", VIEWED: "Opened", SIGNED: "Signed", DECLINED: "Declined" };

export function PressSignControls({
  documentId,
  saveNow,
  insertBoth,
  onWithdrawn,
}: {
  documentId: string;
  /** Saves what is in the editor, so the roles read are the ones on screen. False when it didn't. */
  saveNow: () => Promise<boolean>;
  /** Insert → Signature: both parties, at the cursor. */
  insertBoth: () => void;
  /** The request was withdrawn, so the document can be edited and saved again. */
  onWithdrawn: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [roles, setRoles] = useState<Role[] | null>(null);
  const [sent, setSent] = useState<SentRequest | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  async function refresh() {
    setBusy(true);
    setError(null);
    try {
      const saved = await saveNow();
      const res = await fetch(`/api/documents/${documentId}/press-sign`);
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error ?? "Couldn't read the document.");
      setSent(json.request);
      // DocuSeal is sent the stored file. One already out for signature can't have changed, so it
      // can still be sent again; anything else would go without what was just typed.
      const out = json.request?.status === "SENT" || json.request?.status === "COMPLETED";
      setRoles(saved || out ? json.roles : null);
      if (!saved && !out) throw new Error("Your latest changes aren't saved yet, so this can't be sent. Check your connection and open this again.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't read the document.");
    } finally {
      setBusy(false);
    }
  }

  async function send() {
    if (!roles) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/documents/${documentId}/press-sign`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ signers: roles }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error ?? "Couldn't send it.");
      setSent(json.request);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't send it.");
    } finally {
      setBusy(false);
    }
  }

  async function withdraw() {
    if (!sent) return;
    const someSigned = sent.signers.some((s) => s.status === "SIGNED");
    if (
      !window.confirm(
        `Withdraw this from signing? The links stop working straight away and you can edit the document again.${someSigned ? " The signatures already on it are lost." : ""}`,
      )
    )
      return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/documents/${documentId}/signature-requests/${sent.id}/send`, { method: "DELETE" });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error ?? "Couldn't withdraw it.");
      setSent(null);
      onWithdrawn();
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't withdraw it.");
    } finally {
      setBusy(false);
    }
  }

  async function copy(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(url);
    } catch {
      setCopied(null);
    }
  }

  const ready = roles?.length && roles.every((r) => r.name.trim() && /\S+@\S+\.\S+/.test(r.email));
  const live = sent?.status === "SENT";

  return (
    <>
      <button
        type="button"
        className={BTN}
        onClick={() => {
          setOpen(true);
          void refresh();
        }}
      >
        <PencilSquareIcon className="h-4 w-4" aria-hidden />
        Sign
      </button>

      <Modal open={open} onClose={() => setOpen(false)} title="Send for signature" panelClassName="max-w-lg">
        <div className="space-y-4 p-5">
          {sent ? (
            <section className="space-y-2">
              <p className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.16em] text-[var(--brand-700)]">
                {STATUS[sent.status] ?? sent.status}
              </p>
              <ul className="divide-y divide-[var(--border-1)] rounded-[8px] border border-[var(--border-2)]">
                {sent.signers.map((s) => (
                  <li key={s.signUrl} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                    <span className="min-w-0">
                      <span className="block truncate text-[13px] font-semibold text-[var(--text-1)]">{s.name}</span>
                      <span className="block truncate text-[12px] text-[var(--text-3)]">
                        {s.role} · {SIGNER[s.status] ?? s.status}
                      </span>
                    </span>
                    {live && s.status !== "SIGNED" ? (
                      <button type="button" className="app-button app-button-secondary app-button-sm" onClick={() => void copy(s.signUrl)}>
                        {copied === s.signUrl ? "Copied" : "Copy link"}
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {busy && !roles ? <p className="text-[13px] text-[var(--text-3)]">Saving and reading the signature fields…</p> : null}

          {roles && !roles.length ? (
            <div className="space-y-3">
              <p className="text-[13px] leading-relaxed text-[var(--text-3)]">
                This document has no signature fields yet. Add a block for both parties where the cursor is, or use Insert →
                Signature to choose who signs.
              </p>
              <button
                type="button"
                className="app-button app-button-primary app-button-sm"
                disabled={busy}
                onClick={() => {
                  insertBoth();
                  void refresh();
                }}
              >
                Add signatures here
              </button>
            </div>
          ) : null}

          {roles && roles.length && sent?.status !== "COMPLETED" ? (
            <form
              className="space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                void send();
              }}
            >
              {sent ? (
                <p className="text-[12.5px] text-[var(--text-3)]">Sending again withdraws the links above.</p>
              ) : (
                <p className="text-[13px] leading-relaxed text-[var(--text-3)]">
                  Who signs each part. Everyone gets their own link to send, and signs in DocuSeal.
                </p>
              )}
              {roles.map((r, i) => (
                <fieldset key={r.role} className="space-y-1.5">
                  <legend className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.16em] text-[var(--text-4)]">{r.role}</legend>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <input
                      className="app-input h-9 text-[16px] sm:text-[13px]"
                      placeholder="Name"
                      aria-label={`${r.role} name`}
                      autoComplete="off"
                      value={r.name}
                      onChange={(e) => setRoles(roles.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))}
                    />
                    <input
                      className="app-input h-9 text-[16px] sm:text-[13px]"
                      placeholder="Email"
                      type="email"
                      aria-label={`${r.role} email`}
                      autoComplete="off"
                      value={r.email}
                      onChange={(e) => setRoles(roles.map((x, j) => (j === i ? { ...x, email: e.target.value } : x)))}
                    />
                  </div>
                </fieldset>
              ))}
              <div className="flex flex-wrap justify-end gap-2 pt-1">
                {live ? (
                  <button type="button" className="app-button app-button-secondary app-button-sm" disabled={busy} onClick={() => void withdraw()}>
                    Withdraw
                  </button>
                ) : null}
                <button type="submit" className="app-button app-button-primary app-button-sm" disabled={busy || !ready}>
                  {busy ? "Sending…" : sent ? "Send again" : "Create signing links"}
                </button>
              </div>
            </form>
          ) : null}

          {error ? <p className="text-[12.5px] text-[var(--danger-500)]">{error}</p> : null}
        </div>
      </Modal>
    </>
  );
}
