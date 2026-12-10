"use client";

import { useState } from "react";
import { SettingsCard } from "@/components/settings/settings-card";
import { AutomationPanel, fmtDate, runModeLabel, runStatusLabel } from "@/components/settings/automation/automation-panel";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { LoadingState } from "@/components/ui/motion/loading-state";
import {
  useCuratorStatus,
  useCuratorRuns,
  useRunCurator,
  useCuratorProposalAction,
  useRestoreCuratorRun,
  useUpdateCuratorConfig,
  type CuratorConfig,
  type CuratorProposal,
  type CuratorRunSummary,
} from "@/hooks/use-curator";

const PROPOSAL_LABELS: Record<CuratorProposal["kind"], string> = {
  STARTER_ARCHIVE: "Archive starter",
  STARTER_CONSOLIDATE: "Merge starters (advice only)",
  CHECK_DISABLE: "Switch check off",
  CHECK_SEVERITY: "Change grading",
  CHECK_RELABEL: "Rename check",
};

const STARTER_STATE: Record<string, string> = {
  ACTIVE: "In use",
  STALE: "Idle",
  ARCHIVED: "Archived",
};

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

export function CuratorPanel() {
  const { data: status, isLoading } = useCuratorStatus();
  const { data: runs = [] } = useCuratorRuns();
  const runCurator = useRunCurator();
  const proposalAction = useCuratorProposalAction();
  const restoreRun = useRestoreCuratorRun();
  const updateConfig = useUpdateCuratorConfig();
  const { success, error } = useToast();
  const [restoring, setRestoring] = useState<CuratorRunSummary | null>(null);

  if (isLoading || !status) {
    return <LoadingState label="Loading Curator…" className="py-8" />;
  }

  const config = status.config;
  const latest = status.latestRun;
  const openProposals = (latest?.proposals ?? []).filter((p) => p.status === "open");

  async function act(runId: string, proposalId: string, action: "apply" | "dismiss") {
    try {
      await proposalAction.mutateAsync({ runId, proposalId, action });
      success(action === "apply" ? "Suggestion applied" : "Suggestion dismissed");
    } catch (e) {
      error("Couldn't update the suggestion", e instanceof Error ? e.message : undefined);
    }
  }

  async function restore(run: CuratorRunSummary) {
    try {
      const res = (await restoreRun.mutateAsync(run.id)) as { reversed?: number };
      success("Run undone", `${plural(res?.reversed ?? 0, "starter")} put back.`);
      setRestoring(null);
    } catch (e) {
      error("Couldn't undo the run", e instanceof Error ? e.message : undefined);
    }
  }

  const stats = latest?.stats;
  const aiNote = stats?.aiSkipped ? "No AI review" : latest?.aiModel ? "AI review done" : "No AI review";

  return (
    <>
      <AutomationPanel
        name="Curator"
        description="Tidies the starters library: marks unused starters idle, archives them later, and flags checks that tell you nothing."
        enabled={config.enabled}
        schedule={`Runs every ${plural(config.intervalDays, "day")}${status.nextDueAt ? `; next due ${fmtDate(status.nextDueAt)}` : ""}.`}
        onSetEnabled={(next) => updateConfig.mutateAsync({ enabled: next })}
        onRun={(dryRun) => runCurator.mutateAsync({ dryRun })}
        lastRun={
          latest
            ? {
                facts: [
                  { label: "Starters marked idle", value: stats?.startersStaled ?? 0 },
                  { label: "Starters archived", value: stats?.startersArchived ?? 0 },
                  { label: "Suggestions", value: stats?.proposalsCreated ?? 0 },
                  { label: "Checks reviewed", value: stats?.checksAggregated ?? 0 },
                  { label: "Checks that never fire", value: stats?.deadChecks ?? 0 },
                  { label: "Pass every time", value: stats?.alwaysPassChecks ?? 0 },
                  { label: "Fail every time", value: stats?.noisyChecks ?? 0 },
                ],
                note: [
                  `Last run ${fmtDate(latest.startedAt)}`,
                  runModeLabel(latest.mode),
                  runStatusLabel(latest.status),
                  aiNote,
                  latest.error ? `Error: ${latest.error}` : null,
                ]
                  .filter(Boolean)
                  .join(" · "),
              }
            : null
        }
        noRunsText="No runs yet. A dry run shows what it would do without changing anything."
        switches={[
          {
            key: "consolidate",
            label: "AI review",
            description: "Suggests starters that could be merged. Uses AI credit.",
            checked: config.consolidate,
          },
        ]}
        onSetSwitch={(key, next) => updateConfig.mutateAsync({ [key]: next } as Partial<CuratorConfig>)}
        numbers={[
          { key: "staleAfterDays", label: "Mark idle after (days unused)", value: config.staleAfterDays, max: 365 },
          { key: "archiveAfterDays", label: "Archive after (days unused)", value: config.archiveAfterDays, max: 730 },
          { key: "intervalDays", label: "Run every (days)", value: config.intervalDays, max: 90 },
        ]}
        onSaveNumbers={(values) => updateConfig.mutateAsync(values as Partial<CuratorConfig>)}
        runs={runs.map((r) => {
          const changes = r.transitions.length;
          return {
            id: r.id,
            when: fmtDate(r.startedAt),
            summary: `${runModeLabel(r.mode)} · ${runStatusLabel(r.status)} · ${plural(changes, "change")}`,
            action:
              changes > 0 && r.mode !== "dry_run" ? (
                <Button type="button" variant="secondary" size="xs" onClick={() => setRestoring(r)}>
                  Undo
                </Button>
              ) : undefined,
          };
        })}
      >
        <SettingsCard
          title="Suggestions"
          right={<span className="text-xs text-[var(--text-3)]">{openProposals.length} to review</span>}
        >
          {openProposals.length === 0 ? (
            <p className="text-sm text-[var(--text-3)]">Nothing to review.</p>
          ) : (
            <ul className="divide-y divide-[var(--border-2)]">
              {openProposals.map((p) => {
                const advisory = p.kind === "STARTER_CONSOLIDATE";
                return (
                  <li key={p.id} className="flex flex-wrap items-start justify-between gap-3 py-3 first:pt-0">
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-medium text-[var(--text-3)]">{PROPOSAL_LABELS[p.kind]}</p>
                      <p className="mt-0.5 text-sm text-[var(--text-1)]">{p.targetLabel ?? p.target}</p>
                      <p className="mt-0.5 text-xs text-[var(--text-3)]">{p.rationale}</p>
                    </div>
                    <div className="flex shrink-0 gap-2">
                      {!advisory ? (
                        <Button
                          type="button"
                          variant="primary"
                          size="xs"
                          disabled={proposalAction.isPending}
                          onClick={() => latest && void act(latest.id, p.id, "apply")}
                        >
                          Apply
                        </Button>
                      ) : null}
                      <Button
                        type="button"
                        variant="secondary"
                        size="xs"
                        disabled={proposalAction.isPending}
                        onClick={() => latest && void act(latest.id, p.id, "dismiss")}
                      >
                        Dismiss
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </SettingsCard>

        <SettingsCard title="Least-used starters">
          {status.lruStarters.length === 0 ? (
            <p className="text-sm text-[var(--text-3)]">No starters of your own yet.</p>
          ) : (
            <ul className="divide-y divide-[var(--border-2)]">
              {status.lruStarters.map((s) => (
                <li key={s.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 py-2 text-sm first:pt-0">
                  <span className="min-w-0 truncate text-[var(--text-1)]">{s.name}</span>
                  <span className="shrink-0 text-xs text-[var(--text-3)]">
                    {STARTER_STATE[s.curatorState] ?? s.curatorState} · {plural(s.usageCount, "use")} ·{" "}
                    {s.lastUsedAt ? `last used ${fmtDate(s.lastUsedAt)}` : "never used"}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </SettingsCard>
      </AutomationPanel>

      <Modal open={restoring !== null} onClose={() => setRestoring(null)} title="Undo this run?" panelClassName="w-full max-w-md">
        {restoring ? (
          <>
            <p className="px-5 py-4 text-sm text-[var(--text-2)]">
              The {plural(restoring.transitions.length, "starter")} this run marked idle or archived on{" "}
              {fmtDate(restoring.startedAt)} go back to how they were.
            </p>
            <div className="flex justify-end gap-2 border-t border-[var(--border-2)] px-5 py-3">
              <Button type="button" variant="secondary" onClick={() => setRestoring(null)}>
                Cancel
              </Button>
              <Button type="button" variant="primary" loading={restoreRun.isPending} onClick={() => void restore(restoring)}>
                Undo run
              </Button>
            </div>
          </>
        ) : null}
      </Modal>
    </>
  );
}
