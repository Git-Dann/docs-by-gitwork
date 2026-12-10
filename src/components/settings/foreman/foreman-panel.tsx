"use client";

import { useState } from "react";
import { SettingsCard } from "@/components/settings/settings-card";
import { AutomationPanel, fmtDate, runModeLabel, runStatusLabel } from "@/components/settings/automation/automation-panel";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import { useToast } from "@/components/ui/toast";
import { LoadingState } from "@/components/ui/motion/loading-state";
import {
  useForemanStatus,
  useForemanRuns,
  useRunForeman,
  useUpdateForemanConfig,
  useForemanFindings,
  useForemanFindingAction,
  type ForemanConfig,
  type ForemanRunSummary,
} from "@/hooks/use-foreman";

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/**
 * The Desk has no route of its own: it is the "On Your Desk" dock on every /app page, toggled by
 * ⌘J / Ctrl+J (src/components/desk/desk-drawer.tsx). This presses that shortcut for you.
 */
function openDesk() {
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "j", metaKey: true, ctrlKey: true, bubbles: true }));
}

export function ForemanPanel() {
  const { data: status, isLoading } = useForemanStatus();
  const { data: runs = [] } = useForemanRuns();
  const runForeman = useRunForeman();
  const updateConfig = useUpdateForemanConfig();

  if (isLoading || !status) {
    return <LoadingState label="Loading Foreman…" className="py-8" />;
  }

  const config = status.config;
  const latest = status.latestRun;
  const stats = latest?.stats;
  const aiNote = stats?.aiSkipped ? "No AI summary" : latest?.aiModel ? "AI summary written" : "No AI summary";

  return (
    <AutomationPanel
      name="Foreman"
      description="Checks every active project and developer each morning and puts anything overdue or at risk on admins' Desks."
      enabled={config.enabled}
      schedule={`Runs every morning at 9${status.nextDueAt ? `; next ${fmtDate(status.nextDueAt)}` : ""}.`}
      onSetEnabled={(next) => updateConfig.mutateAsync({ enabled: next })}
      onRun={(dryRun) => runForeman.mutateAsync({ dryRun })}
      lastRun={
        latest
          ? {
              facts: [
                { label: "Critical", value: stats?.critical ?? 0 },
                { label: "At risk", value: stats?.warn ?? 0 },
                { label: "Watch", value: stats?.info ?? 0 },
                { label: "New today", value: stats?.newSinceLast ?? 0 },
                { label: "Blind spots", value: stats?.blindSpots ?? 0 },
                { label: "Clients checked", value: stats?.clientsScanned ?? 0 },
                { label: "Developers checked", value: stats?.developersScanned ?? 0 },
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
      noRunsText="No runs yet. A dry run shows today's picture without telling anyone."
      switches={[
        {
          key: "consolidate",
          label: "AI summary",
          description: "Writes a short summary of the day on the Desk. Uses AI credit.",
          checked: config.consolidate,
        },
      ]}
      onSetSwitch={(key, next) => updateConfig.mutateAsync({ [key]: next } as Partial<ForemanConfig>)}
      numbers={[
        { key: "dueSoonDays", label: "Due soon means within (days)", value: config.dueSoonDays, max: 30 },
        { key: "criticalOverdue", label: "Critical when this many tasks are overdue", value: config.criticalOverdue, max: 100 },
        { key: "staleDoingDays", label: "Stalled after (days in progress)", value: config.staleDoingDays, max: 90 },
      ]}
      onSaveNumbers={(values) => updateConfig.mutateAsync(values as Partial<ForemanConfig>)}
      runs={runs.map((r: ForemanRunSummary) => ({
        id: r.id,
        when: fmtDate(r.startedAt),
        summary: `${runModeLabel(r.mode)} · ${runStatusLabel(r.status)} · ${plural((r.stats?.critical ?? 0) + (r.stats?.warn ?? 0), "risk")}`,
      }))}
    >
      <HiddenFindings />
    </AutomationPanel>
  );
}

type Hidden = "muted" | "dismissed";

/**
 * Only what has been hidden, to bring back. Today's findings, and hiding them, live on the Desk
 * (src/components/desk/desk-foreman.tsx): daily triage doesn't belong in Settings.
 */
function HiddenFindings() {
  const { data: view, isLoading } = useForemanFindings();
  const act = useForemanFindingAction();
  const { success, error } = useToast();
  const [show, setShow] = useState<Hidden>("muted");

  const findings = view?.findings ?? [];
  const muted = findings.filter((f) => f.state === "muted");
  const dismissed = findings.filter((f) => f.state === "dismissed");
  const list = show === "muted" ? muted : dismissed;

  async function restore(key: string, headline: string) {
    try {
      await act.mutateAsync({ findingKeys: [key], action: "clear" });
      success("Finding back on the Desk", headline);
    } catch (e) {
      error("Couldn't restore the finding", e instanceof Error ? e.message : undefined);
    }
  }

  return (
    <SettingsCard
      title="Hidden findings"
      description={
        <>
          Today&apos;s findings are on your Desk.{" "}
          <button type="button" onClick={openDesk} className="font-medium text-[var(--brand-700)] underline-offset-2 hover:underline">
            Open your Desk
          </button>{" "}
          (⌘J)
        </>
      }
      right={
        <Segmented<Hidden>
          label="Show"
          value={show}
          onChange={setShow}
          options={[
            { value: "muted", label: "Muted", count: muted.length },
            { value: "dismissed", label: "Dismissed", count: dismissed.length },
          ]}
        />
      }
    >
      <p className="mb-3 text-sm text-[var(--text-3)]">
        {show === "muted"
          ? "Muted for good: they don't come back until you restore them."
          : "Hidden until worse: they come back by themselves if they get worse."}
      </p>
      {isLoading ? (
        <LoadingState label="Loading findings…" className="py-4" />
      ) : list.length === 0 ? (
        <p className="text-sm text-[var(--text-3)]">{show === "muted" ? "Nothing muted." : "Nothing dismissed."}</p>
      ) : (
        <ul className="divide-y divide-[var(--border-2)]">
          {list.map((f) => (
            <li key={f.key} className="flex items-center gap-3 py-2.5">
              <span className="min-w-0 flex-1 text-sm text-[var(--text-2)]">{f.headline}</span>
              <Button
                type="button"
                variant="secondary"
                size="xs"
                disabled={act.isPending}
                aria-label={`Restore: ${f.headline}`}
                onClick={() => void restore(f.key, f.headline)}
              >
                Restore
              </Button>
            </li>
          ))}
        </ul>
      )}
    </SettingsCard>
  );
}
