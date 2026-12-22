"use client";

/**
 * Share and Analytics for a Press document (§338), in the editor's toolbar.
 *
 * Share mints (or reuses) the document's public link, the same `/docs/[token]` every document
 * shares through; a Press document opens there in a read-only viewer that times each page and
 * records each link clicked. Analytics shows those figures, page by page, and is Admin and Super
 * Admin only: the server strips page and click detail for anyone else as well.
 */

import { usePublicLink } from "@/components/brand/workspace-identity-context";
import { useState } from "react";
import { ChartBarIcon, LinkIcon } from "@heroicons/react/24/outline";
import { Modal } from "@/components/ui/modal";
import { DocumentAnalyticsPanel } from "@/components/proposals/document-analytics-panel";
import { shareEmailHref, type ShareEmail } from "@/lib/share-email";

const BTN =
  "inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-[var(--border-2)] bg-[var(--surface-0)] px-2.5 text-[12.5px] font-semibold text-[var(--text-2)] transition hover:border-[var(--brand-600)] hover:text-[var(--text-1)] disabled:opacity-60";

export function PressShareControls({
  documentId,
  canShare,
  canSeeAnalytics,
  initialToken,
  initiallyShared,
  email,
}: {
  documentId: string;
  canShare: boolean;
  canSeeAnalytics: boolean;
  initialToken: string | null;
  initiallyShared: boolean;
  /** For "Email it to the client" (§342). The link is added once it exists. */
  email?: Omit<ShareEmail, "url">;
}) {
  const [token, setToken] = useState(initiallyShared ? initialToken : null);
  const [shareOpen, setShareOpen] = useState(false);
  const [analyticsOpen, setAnalyticsOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  // On the business's own domain once verified (§423).
  const publicLink = usePublicLink();
  const url = token && typeof window !== "undefined" ? publicLink("docs", token) : null;

  async function openShare() {
    setShareOpen(true);
    setError(null);
    if (token) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/documents/${documentId}/share`, { method: "POST" });
      const json = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(json?.error?.message ?? json?.error ?? "Could not share this document.");
      setToken(json.data?.shareToken ?? json.shareToken ?? null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not share this document.");
    } finally {
      setBusy(false);
    }
  }

  async function stopSharing() {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/documents/${documentId}/share`, { method: "DELETE" });
      if (!response.ok) throw new Error("Could not stop sharing.");
      setToken(null);
      setShareOpen(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not stop sharing.");
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setError("Copy failed: select the link and copy it.");
    }
  }

  if (!canShare && !canSeeAnalytics) return null;

  return (
    <span className="ml-2 inline-flex items-center gap-1.5">
      {canShare ? (
        <button type="button" className={BTN} onClick={() => void openShare()}>
          <LinkIcon className="h-4 w-4" aria-hidden />
          {token ? "Shared" : "Share"}
        </button>
      ) : null}
      {canSeeAnalytics ? (
        <button type="button" className={BTN} onClick={() => setAnalyticsOpen(true)}>
          <ChartBarIcon className="h-4 w-4" aria-hidden />
          Analytics
        </button>
      ) : null}

      <Modal open={shareOpen} onClose={() => setShareOpen(false)} title="Share link" panelClassName="max-w-lg">
        <div className="space-y-3 p-5">
          <p className="text-[13px] leading-relaxed text-[var(--text-3)]">
            Anyone with the link can read this document and download it as Word. Each page they read and
            each link they click shows in Analytics.
          </p>
          {busy && !url ? <p className="text-[13px] text-[var(--text-3)]">Creating the link…</p> : null}
          {url ? (
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                readOnly
                value={url}
                aria-label="Share link"
                onFocus={(e) => e.currentTarget.select()}
                className="app-input h-9 min-w-0 flex-1 font-mono text-[16px] sm:text-[12.5px]"
              />
              <button type="button" className="app-button app-button-primary app-button-sm" onClick={() => void copy()}>
                {copied ? "Copied" : "Copy link"}
              </button>
            </div>
          ) : null}
          {error ? <p className="text-[12.5px] text-[var(--danger-500)]">{error}</p> : null}
          {url ? (
            <div className="flex items-center justify-between gap-3 pt-1">
              <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
                <a href={url} target="_blank" rel="noopener noreferrer" className="text-[12.5px] font-semibold text-[var(--brand-700)]">
                  Open as the client sees it &rarr;
                </a>
                {email ? (
                  <a
                    href={shareEmailHref({ ...email, url })}
                    title={email.to ? `A draft to ${email.to} in your mail app` : "A draft in your mail app"}
                    className="text-[12.5px] font-semibold text-[var(--brand-700)]"
                  >
                    {email.to && email.toName ? `Email it to ${email.toName.trim().split(/\s+/)[0]}` : "Email it"} &rarr;
                  </a>
                ) : null}
              </span>
              <button
                type="button"
                className="app-button app-button-tertiary app-button-sm"
                disabled={busy}
                onClick={() => void stopSharing()}
              >
                Stop sharing
              </button>
            </div>
          ) : null}
        </div>
      </Modal>

      {canSeeAnalytics ? (
        <Modal open={analyticsOpen} onClose={() => setAnalyticsOpen(false)} title="Analytics" panelClassName="max-w-2xl">
          <div className="max-h-[75vh] overflow-y-auto p-5">{analyticsOpen ? <DocumentAnalyticsPanel documentId={documentId} /> : null}</div>
        </Modal>
      ) : null}
    </span>
  );
}
