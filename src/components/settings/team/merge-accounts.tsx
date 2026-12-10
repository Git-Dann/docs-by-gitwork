"use client";

/**
 * Merge two accounts for one person (Super Admin only). Used when someone was set up
 * under an old or placeholder email and then signed in with their work one, leaving two
 * accounts. Everything moves to the one you keep, then the other is deleted: irreversible,
 * so it is confirmed in a dialog first.
 *
 * Either account may have no membership in this workspace (a bare sign-in), so each
 * picker also takes an email typed by hand.
 */

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { SettingsCard } from "@/components/settings/settings-card";
import type { ManagedMember } from "@/components/settings/team/user-management-table";

const OTHER = "__other__";

interface MergeResult {
  transferred?: {
    clientAssignments?: number;
    tasks?: number;
    taskAssignees?: number;
    leaveRequests?: number;
    expenses?: number;
    dailyUpdates?: number;
    taskComments?: number;
    candidateEmailUpdated?: boolean;
  };
  membershipAction?: "transferred" | "merged_role" | "kept" | "none";
}

const MEMBERSHIP_WORDS: Record<NonNullable<MergeResult["membershipAction"]>, string> = {
  transferred: "Their membership moved to the account you kept",
  merged_role: "The account you kept now has the higher of the two roles",
  kept: "The account you kept keeps its own role",
  none: "Neither account was a member of this workspace",
};

function resultLines(r: MergeResult): string[] {
  const t = r.transferred ?? {};
  const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  const lines = [
    plural(t.clientAssignments ?? 0, "client assignment"),
    plural((t.tasks ?? 0) + (t.taskAssignees ?? 0), "task"),
    plural(t.leaveRequests ?? 0, "leave request"),
    plural(t.expenses ?? 0, "expense"),
    plural(t.dailyUpdates ?? 0, "daily update"),
  ];
  if (t.candidateEmailUpdated) lines.push("Their Staff record now uses the kept email");
  if (r.membershipAction) lines.push(MEMBERSHIP_WORDS[r.membershipAction]);
  return lines;
}

function AccountPicker({
  id,
  label,
  members,
  choice,
  onChoice,
  email,
  onEmail,
}: {
  id: string;
  label: string;
  members: ManagedMember[];
  choice: string;
  onChoice: (v: string) => void;
  email: string;
  onEmail: (v: string) => void;
}) {
  return (
    <div>
      <label htmlFor={id} className="app-field-label mb-1.5">
        {label}
      </label>
      <select id={id} className="app-select w-full text-base sm:text-sm" value={choice} onChange={(e) => onChoice(e.target.value)}>
        <option value="">Choose someone…</option>
        {members.map((m) => (
          <option key={m.id} value={m.user.email}>
            {m.user.name ? `${m.user.name} (${m.user.email})` : m.user.email}
          </option>
        ))}
        <option value={OTHER}>Someone not listed…</option>
      </select>
      {choice === OTHER ? (
        <input
          type="email"
          value={email}
          onChange={(e) => onEmail(e.target.value)}
          placeholder="name@example.com"
          aria-label={`${label}: email`}
          className="app-input mt-2 text-base sm:text-sm"
        />
      ) : null}
    </div>
  );
}

export function MergeAccountsCard({ members, onMerged }: { members: ManagedMember[]; onMerged: () => void }) {
  const toast = useToast();
  const [keepChoice, setKeepChoice] = useState("");
  const [keepOther, setKeepOther] = useState("");
  const [mergeChoice, setMergeChoice] = useState("");
  const [mergeOther, setMergeOther] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<{ keep: string; merged: string; lines: string[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const keepEmail = (keepChoice === OTHER ? keepOther : keepChoice).trim().toLowerCase();
  const mergeEmail = (mergeChoice === OTHER ? mergeOther : mergeChoice).trim().toLowerCase();
  const same = keepEmail !== "" && keepEmail === mergeEmail;
  const ready = keepEmail !== "" && mergeEmail !== "" && !same;

  const sorted = [...members].sort((a, b) =>
    (a.user.name ?? a.user.email).localeCompare(b.user.name ?? b.user.email),
  );

  async function run() {
    setLoading(true);
    setError(null);
    setResult(null);
    try {
      const res = await fetch("/api/dev/merge-accounts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ keepEmail, mergeEmail }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        const message = json?.error ?? "Merge failed";
        setError(message);
        toast.error("Couldn't merge the accounts", message);
      } else {
        setResult({ keep: keepEmail, merged: mergeEmail, lines: resultLines(json?.data ?? json ?? {}) });
        toast.success("Accounts merged");
        setKeepChoice("");
        setKeepOther("");
        setMergeChoice("");
        setMergeOther("");
        onMerged();
      }
    } catch {
      setError("Couldn't reach Foundry. Try again.");
      toast.error("Couldn't merge the accounts", "Couldn't reach Foundry. Try again.");
    }
    setLoading(false);
    setConfirming(false);
  }

  // A rare, irreversible action, so it's one quiet row here and the whole thing happens in a
  // dialog: choose the two accounts, then confirm. The page isn't painted red for something
  // used a few times a year.
  const [open, setOpen] = useState(false);
  const close = () => {
    if (loading) return;
    setOpen(false);
    setConfirming(false);
  };

  return (
    <SettingsCard
      title="Merge accounts"
      description="For one person with two accounts, such as an old email and their work one."
      right={
        <Button type="button" variant="secondary" size="xs" onClick={() => { setResult(null); setError(null); setOpen(true); }}>
          Merge two accounts…
        </Button>
      }
    >
      {result ? (
        <div className="text-sm text-[var(--text-2)]">
          <p className="font-medium text-[var(--text-1)]">
            Merged {result.merged} into {result.keep}. Moved across:
          </p>
          <ul className="mt-1.5 list-disc space-y-0.5 pl-5 text-[var(--text-3)]">
            {result.lines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="text-[13px] text-[var(--text-3)]">
          Everything moves to the account you keep, then the other is deleted. Super Admins only.
        </p>
      )}

      <Modal open={open} onClose={close} title={confirming ? "MERGE THESE ACCOUNTS?" : "MERGE ACCOUNTS"} panelClassName="w-full max-w-xl">
        {confirming ? (
          <>
            <div className="space-y-2 px-5 py-4 text-sm text-[var(--text-2)]">
              <p>
                Everything belonging to <strong>{mergeEmail}</strong> moves to <strong>{keepEmail}</strong>: client
                assignments, tasks, leave, expenses and daily updates.
              </p>
              <p>
                Then <strong>{mergeEmail}</strong> is deleted. This can&rsquo;t be undone.
              </p>
            </div>
            <div className="flex justify-end gap-2 border-t border-[var(--border-2)] px-5 py-3">
              <Button type="button" variant="secondary" onClick={() => setConfirming(false)} disabled={loading}>
                Back
              </Button>
              <Button type="button" variant="danger" onClick={() => void run().then(() => setOpen(false))} loading={loading}>
                Merge and delete
              </Button>
            </div>
          </>
        ) : (
          <>
            <div className="grid gap-4 px-5 py-4 sm:grid-cols-2">
              <AccountPicker
                id="merge-keep"
                label="Keep"
                members={sorted}
                choice={keepChoice}
                onChoice={setKeepChoice}
                email={keepOther}
                onEmail={setKeepOther}
              />
              <AccountPicker
                id="merge-from"
                label="Merge in, then delete"
                members={sorted}
                choice={mergeChoice}
                onChoice={setMergeChoice}
                email={mergeOther}
                onEmail={setMergeOther}
              />
              {same ? <p className="text-xs text-[var(--danger-600)] sm:col-span-2">Choose two different accounts.</p> : null}
              {error ? (
                <p role="alert" className="text-sm text-[var(--danger-600)] sm:col-span-2">
                  {error}
                </p>
              ) : null}
            </div>
            <div className="flex justify-end gap-2 border-t border-[var(--border-2)] px-5 py-3">
              <Button type="button" variant="secondary" onClick={close}>
                Cancel
              </Button>
              <Button type="button" variant="danger" disabled={!ready} onClick={() => setConfirming(true)}>
                Merge accounts…
              </Button>
            </div>
          </>
        )}
      </Modal>
    </SettingsCard>
  );
}
