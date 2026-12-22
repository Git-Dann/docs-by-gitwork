"use client";

/**
 * "Our Terms have changed" (CLAUDE.md §425): a small card in the corner, for a member of a business
 * other than Gitwork who hasn't accepted the current TERMS_VERSION. Non-blocking by design: it never
 * stops anyone working. "Later" hides it for this browser tab only; it comes back next visit until
 * they accept. A blocking gate is possible later, and deliberately not built yet.
 */

import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/api";
import { TERMS_VERSION, legalPath } from "@/lib/legal";

const LATER_KEY = `foundry.terms-later.${TERMS_VERSION}`;

export function TermsReviewBanner() {
  const [hidden, setHidden] = useState(true);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let later = false;
    try {
      later = window.sessionStorage.getItem(LATER_KEY) === "1";
    } catch {
      // Storage can be blocked; the banner simply shows.
    }
    setHidden(later);
  }, []);

  if (hidden) return null;

  async function accept() {
    setSaving(true);
    setFailed(false);
    try {
      await apiFetch("/api/account/terms", { method: "POST" });
      setHidden(true);
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }

  function later() {
    try {
      window.sessionStorage.setItem(LATER_KEY, "1");
    } catch {
      // Nothing to do: it hides for now either way.
    }
    setHidden(true);
  }

  return (
    <div
      role="region"
      aria-label="Updated Terms"
      className="fixed inset-x-4 bottom-16 z-50 rounded-[10px] border border-[var(--border-2)] bg-[var(--surface-0)] p-4 shadow-[var(--shadow-lg)] sm:left-auto sm:right-4 sm:w-[360px]"
    >
      <p className="text-sm font-semibold text-[var(--text-1)]">Please review Foundry&rsquo;s Terms</p>
      <p className="mt-1 text-[13px] text-[var(--text-3)]">
        Please read the{" "}
        <a href={legalPath("terms-of-service")} target="_blank" rel="noopener" className="underline underline-offset-2">
          Terms
        </a>{" "}
        and{" "}
        <a href={legalPath("privacy-notice")} target="_blank" rel="noopener" className="underline underline-offset-2">
          Privacy notice
        </a>
        , then accept them.
      </p>
      {failed ? (
        <p role="alert" className="mt-2 text-[13px] text-[var(--danger-500)]">
          Couldn&rsquo;t save that. Try again.
        </p>
      ) : null}
      <div className="mt-3 flex gap-2">
        <button type="button" className="app-button app-button-primary app-button-sm" disabled={saving} onClick={() => void accept()}>
          {saving ? "Saving…" : "I accept"}
        </button>
        <button type="button" className="app-button app-button-secondary app-button-sm" onClick={later}>
          Later
        </button>
      </div>
    </div>
  );
}
