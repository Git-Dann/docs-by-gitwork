"use client";

/**
 * The business suite's follow-ups in the Press toolbar (§340): "Invoice this quote" on a suite
 * quote, "Next invoice" on a suite invoice. Each writes a new invoice for the same client with the
 * lines the source was created with, a fresh number and today's date, and opens it. Admins and
 * Super Admins only; the route checks again.
 */

import { DocumentDuplicateIcon } from "@heroicons/react/24/outline";
import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  FOLLOW_UP_LABEL,
  followUpsFor,
  type SuiteFollowUp,
} from "@/lib/press-billing";

const HINT: Record<SuiteFollowUp, string> = {
  "invoice-from-quote":
    "A new invoice for this client, with this quote's lines and its number as the reference",
  "next-invoice":
    "A new invoice for this client with the same lines, a new number and today's date",
};

export function PressSuiteActions({
  documentId,
  pressSuite,
}: {
  documentId: string;
  pressSuite: unknown;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<SuiteFollowUp | null>(null);
  const [error, setError] = useState<string | null>(null);
  const actions = followUpsFor(pressSuite);
  if (!actions.length) return null;

  async function run(kind: SuiteFollowUp) {
    if (busy) return;
    setBusy(kind);
    setError(null);
    try {
      const r = await fetch(`/api/documents/${documentId}/suite-follow-up`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind }),
      });
      const j = await r.json().catch(() => null);
      if (!r.ok || !j?.proposal?.id)
        throw new Error(j?.error ?? "Could not write the invoice.");
      router.push(`/app/docs/press/${j.proposal.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not write the invoice.");
      setBusy(null);
    }
  }

  return (
    <>
      {actions.map((kind) => (
        <button
          key={kind}
          type="button"
          title={HINT[kind]}
          className="app-button app-button-secondary app-button-sm"
          disabled={busy !== null}
          onClick={() => void run(kind)}
        >
          <DocumentDuplicateIcon className="h-4 w-4" aria-hidden />
          {busy === kind ? "Writing…" : FOLLOW_UP_LABEL[kind]}
        </button>
      ))}
      {error ? (
        <span role="alert" className="text-[12px] text-[var(--danger-500)]">
          {error}
        </span>
      ) : null}
    </>
  );
}
