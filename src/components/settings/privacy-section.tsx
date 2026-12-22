"use client";

import { SettingsCard } from "@/components/settings/settings-card";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/components/ui/toast";
import { useAccount, useToggleDevRates, useToggleDocsBackup } from "@/hooks/use-account";
import { isSuperAdmin } from "@/types/auth";
import { DeleteBusiness } from "@/components/settings/delete-business";
import { isHomeWorkspaceSlug } from "@/lib/workspace-gate";

/**
 * What we keep, and for how long — only what actually runs.
 *
 * Every timed row is enforced in code; check it there before changing a word:
 *   - Docs view events: src/server/retention/policies.ts (cold at 60 days, purge-eligible at 365,
 *     deleted only when someone approves it on the Desk — desk-purge-review.tsx). The sweep skips a
 *     workspace with no cold store (Drive backup off and no COLD_STORE_DIR).
 *   - Dispatch chats: src/server/dispatch/assistant/purge.ts (90 days after last use).
 *   - Foundry OS audio: src/server/os/audio-retention.ts (30 days after upload).
 *   - Archived members: src/server/auth/member-status.ts ARCHIVE_RETENTION_DAYS (30), purged by
 *     /api/cron/member-purge.
 * Anything without a policy says "Kept". Don't promise a window nothing enforces.
 */
const RETENTION_ROWS: { what: string; howLong: string; detail: string }[] = [
  {
    what: "Docs view events",
    howLong: "60 days, then archived",
    detail: "Moved out of the live database when a backup store is set up. Deleted after a year, once someone approves it on the Desk.",
  },
  {
    what: "Dispatch chats",
    howLong: "90 days",
    detail: "Deleted 90 days after a chat was last used. Changes Dispatch made are kept as a record.",
  },
  {
    what: "Foundry OS recordings",
    howLong: "30 days",
    detail: "The audio is deleted 30 days after upload. Its transcript and notes are kept.",
  },
  {
    what: "Archived members",
    howLong: "30 days",
    detail: "Can be restored for 30 days, then their membership is removed.",
  },
  { what: "Audit log", howLong: "Kept", detail: "No time limit." },
  {
    what: "Clients, documents, Pulse scans, Care conversations and call notes",
    howLong: "Kept",
    detail: "Until someone deletes them.",
  },
];

export function PrivacySection() {
  const account = useAccount();
  const canManage = isSuperAdmin(account.data?.role ?? "");
  // §420: a business's own Super Admin can ask for it to be deleted. Never Gitwork's.
  const slug = account.data?.workspaceSlug ?? null;
  const canDeleteBusiness = canManage && !!slug && !isHomeWorkspaceSlug(slug);

  return (
    <div className="space-y-8">
      {canManage ? <MoneyAndBackups /> : null}

      <SettingsCard title="What we keep" description="How long each kind of data stays, as it runs today.">
        <div className="overflow-x-auto">
          <div className="app-table-shell min-w-[560px]">
            <table className="app-table">
              <thead>
                <tr>
                  <th>Data</th>
                  <th className="w-[160px]">How long</th>
                  <th>Detail</th>
                </tr>
              </thead>
              <tbody>
                {RETENTION_ROWS.map((row) => (
                  <tr key={row.what}>
                    <td className="font-medium text-[var(--text-1)]">{row.what}</td>
                    <td className="text-[var(--text-2)]">{row.howLong}</td>
                    <td className="text-[var(--text-3)]">{row.detail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </SettingsCard>

      {canDeleteBusiness && slug ? <DeleteBusiness slug={slug} /> : null}
    </div>
  );
}

/** Super Admin only, like the two APIs behind them (/api/settings/dev-rates, /api/settings/docs-backup). */
function MoneyAndBackups() {
  const account = useAccount();
  const toggleDevRates = useToggleDevRates();
  const toggleDocsBackup = useToggleDocsBackup();
  const { success, error } = useToast();

  const showDevRates = account.data?.showDevRates ?? false;
  const docsBackupEnabled = account.data?.docsBackupEnabled ?? false;

  async function setDevRates(next: boolean) {
    try {
      await toggleDevRates.mutateAsync(next);
      success(next ? "Money is shown" : "Money is hidden");
    } catch (e) {
      error("Couldn't change who sees money", e instanceof Error ? e.message : undefined);
    }
  }

  async function setDocsBackup(next: boolean) {
    try {
      await toggleDocsBackup.mutateAsync(next);
      success(next ? "Drive backup is on" : "Drive backup is off");
    } catch (e) {
      error("Couldn't change Drive backup", e instanceof Error ? e.message : undefined);
    }
  }

  return (
    <>
      <SettingsCard title="Who sees money">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="text-sm font-medium text-[var(--text-1)]">Developer rates</p>
            <p className="mt-0.5 text-sm text-[var(--text-3)]">
              Shows client costs, rates and the cash-flow summary on the Desk. Off hides them from everyone, which is
              safe for demos.
            </p>
          </div>
          <Switch
            checked={showDevRates}
            disabled={toggleDevRates.isPending}
            label="Developer rates"
            onChange={(next) => void setDevRates(next)}
          />
        </div>
      </SettingsCard>

      <SettingsCard title="Backups">
        <div className="space-y-3">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <p className="text-sm font-medium text-[var(--text-1)]">Google Drive backup</p>
              <p className="mt-0.5 text-sm text-[var(--text-3)]">
                Copies documents to the backup Google account&apos;s Drive. Needs that account connected.
              </p>
            </div>
            <Switch
              checked={docsBackupEnabled}
              disabled={toggleDocsBackup.isPending}
              label="Google Drive backup"
              onChange={(next) => void setDocsBackup(next)}
            />
          </div>
          <p className="text-sm text-[var(--text-3)]">With this on, a client&apos;s whole folder can also be archived to Drive from their Portal page.</p>
        </div>
      </SettingsCard>
    </>
  );
}
