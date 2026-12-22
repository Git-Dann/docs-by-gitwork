"use client";

/**
 * Settings → Profile → Your data (CLAUDE.md §425): a person's own data rights, without asking
 * anyone. "Download my data" is a JSON file of their own personal data; "Delete my account" sends
 * a request to Gitwork's platform admins, who carry it out within a month
 * (src/server/privacy/erasure.ts). Nothing is deleted from here.
 *
 * Not shown in Gitwork's own workspace: Gitwork's people are its staff, and their records go
 * through HR. Gitwork sees no change.
 */

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api";
import { useAccount } from "@/hooks/use-account";
import { isHomeWorkspaceSlug } from "@/lib/workspace-gate";
import { KIND_LABELS, STATUS_LABELS, type PrivacyRequestKind, type PrivacyRequestStatus } from "@/lib/privacy-requests";
import { PRIVACY_REQUEST_PATH, legalPath } from "@/lib/legal";
import { SettingsCard } from "@/components/settings/settings-card";
import { Modal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";

interface OwnRequest {
  id: string;
  kind: PrivacyRequestKind;
  status: PrivacyRequestStatus;
  dueAt: string;
  createdAt: string;
  closedAt: string | null;
}

const KEY = ["account", "privacy-requests"] as const;

function day(iso: string): string {
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

export function YourDataCard() {
  const account = useAccount();
  const slug = account.data?.workspaceSlug;
  if (account.isPending || !account.data || isHomeWorkspaceSlug(slug)) return null;
  return <YourDataBody />;
}

function YourDataBody() {
  const qc = useQueryClient();
  const { success, error } = useToast();
  const [confirming, setConfirming] = useState(false);
  const [reason, setReason] = useState("");
  const requests = useQuery({
    queryKey: KEY,
    queryFn: async () => (await apiFetch<{ requests: OwnRequest[] }>("/api/account/privacy/requests")).requests,
  });
  const askDelete = useMutation({
    mutationFn: () =>
      apiFetch<{ id: string; dueAt: string; alreadyOpen: boolean }>("/api/account/privacy/requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "DELETE", ...(reason.trim() ? { details: reason.trim() } : {}) }),
      }),
    onSuccess: (r) => {
      setConfirming(false);
      setReason("");
      void qc.invalidateQueries({ queryKey: KEY });
      success(r.alreadyOpen ? "Your request is already with us" : "Request sent", `We'll act on it by ${day(r.dueAt)}.`);
    },
    onError: (e) => error("Couldn't send your request", e instanceof Error ? e.message : undefined),
  });
  const shown = (requests.data ?? []).filter((r) => r.kind !== "ACCESS" || r.status !== "DONE").slice(0, 5);

  return (
    <SettingsCard
      title="Your data"
      description={
        <>
          Your rights under data protection law. See the{" "}
          <a href={legalPath("privacy-notice")} className="underline underline-offset-2">
            privacy notice
          </a>
          .
        </>
      }
    >
      <div className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <p className="text-sm font-medium text-[var(--text-1)]">Download my data</p>
            <p className="mt-0.5 text-sm text-[var(--text-3)]">
              A file of the personal data Foundry holds about you: your account, settings, and what you have written. Your
              business&rsquo;s own records are theirs to export.
            </p>
          </div>
          <a href="/api/account/privacy/export" download className="app-button app-button-secondary app-button-sm shrink-0 self-start">
            Download
          </a>
        </div>

        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <p className="text-sm font-medium text-[var(--text-1)]">Delete my account</p>
            <p className="mt-0.5 text-sm text-[var(--text-3)]">
              Ask us to delete your Foundry account. We do it within a month. What you made for your business stays with the
              business, under &ldquo;Former user&rdquo;.
            </p>
          </div>
          <button type="button" className="app-button app-button-secondary app-button-sm shrink-0 self-start" onClick={() => setConfirming(true)}>
            Ask to delete
          </button>
        </div>

        {shown.length ? (
          <ul className="space-y-1 text-[13px] text-[var(--text-3)]">
            {shown.map((r) => (
              <li key={r.id}>
                {KIND_LABELS[r.kind] ?? r.kind}: {STATUS_LABELS[r.status] ?? r.status}, asked {day(r.createdAt)}
                {r.closedAt ? `, closed ${day(r.closedAt)}` : `, due by ${day(r.dueAt)}`}
              </li>
            ))}
          </ul>
        ) : null}

        <p className="text-[13px] text-[var(--text-3)]">
          Something else, such as correcting your data?{" "}
          <a href={PRIVACY_REQUEST_PATH} className="underline underline-offset-2">
            Make a privacy request
          </a>
          .
        </p>
      </div>

      <Modal open={confirming} onClose={() => setConfirming(false)} title="Delete my account" panelClassName="w-full max-w-md">
        <div className="space-y-3 p-5 text-sm text-[var(--text-2)]">
          <p>
            We&rsquo;ll remove your account, your sign-in and your private items (My work, notifications), and replace your
            name and email with &ldquo;Former user&rdquo;. Tasks, comments and documents you made for your business stay with
            the business.
          </p>
          <p>If you are the only Super Admin of your business, make someone else one first, or ask for the business to be deleted.</p>
          <label className="block space-y-1.5">
            <span className="text-xs font-semibold text-[var(--text-3)]">Anything we should know (optional)</span>
            <textarea maxLength={2000} rows={3} value={reason} onChange={(e) => setReason(e.target.value)} className="app-input w-full px-3 py-2" />
          </label>
          <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
            <button type="button" className="app-button app-button-secondary app-button-md" onClick={() => setConfirming(false)}>
              Cancel
            </button>
            <button type="button" className="app-button app-button-danger app-button-md" disabled={askDelete.isPending} onClick={() => askDelete.mutate()}>
              {askDelete.isPending ? "Sending…" : "Send request"}
            </button>
          </div>
        </div>
      </Modal>
    </SettingsCard>
  );
}
