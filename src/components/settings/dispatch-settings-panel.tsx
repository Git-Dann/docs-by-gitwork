"use client";

/**
 * Dispatch → Settings (Super Admins, §156): the switch that releases the assistant to the team, and
 * AI spend: the meter, the budget the hourly check alerts against, and the Anthropic Admin key that
 * makes those figures Anthropic's own. The Figma token and the link check live with the sources on
 * Dispatch → Knowledge base (Dec 2026 Settings audit).
 */

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SettingsCard } from "@/components/settings/settings-card";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { Segmented } from "@/components/ui/segmented";
import { useToast } from "@/components/ui/toast";
import { LoadingState } from "@/components/ui/motion/loading-state";
import { apiFetch } from "@/lib/api";
import { cn } from "@/lib/format";
import { formatBudgetUsd } from "@/lib/dispatch/budget";
import { formatLatency, type SlackHealth } from "@/lib/dispatch/slack-health";
import { DatePicker } from "@/components/ui/date-picker";
import { formatDisplayDate } from "@/lib/calendar-date";

interface DispatchSettings {
  assistantEnabled: boolean;
  budgetUsd: number;
  budgetSince: string | null;
  budgetHardStop?: boolean;
  /** The stop is on and spend has reached the budget: every AI feature is paused (§376). */
  hardStopInForce?: boolean;
  figmaConnected: boolean;
  anthropicConnected: boolean;
  anthropicKeyFromServer: boolean;
  spend: {
    budgetUsd: number;
    spentUsd: number;
    dispatchUsd: number;
    /** Providers other than Anthropic, from Foundry's estimate (§376). */
    otherProvidersUsd?: number;
    source: "anthropic" | "estimate";
    billedThrough: string | null;
    anthropicError: boolean;
    period: { label: string };
  };
  slack?: SlackHealth;
}

type PendingAction = "switch" | "budget" | "hard-stop" | "anthropic" | "anthropic-off";

type Patch = Partial<{
  assistantEnabled: boolean;
  budgetUsd: number;
  budgetSince: string | null;
  budgetHardStop: boolean;
  anthropicAdminKey: string | null;
}>;

type CountFrom = "month" | "date";

export const DISPATCH_SETTINGS_KEY = ["dispatch-settings"];

/** A connection's state: a dot and a word, the way the Library shows a file's. */
export function ConnectionStatus({ connected, label }: { connected: boolean; label?: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-[var(--text-2)]">
      <span aria-hidden className={cn("widget-status-dot", connected && "widget-status-dot--success")} />
      {label ?? (connected ? "Connected" : "Not connected")}
    </span>
  );
}

export function DispatchSettingsPanel() {
  const qc = useQueryClient();
  const { success, error } = useToast();
  const { data, isLoading } = useQuery({ queryKey: DISPATCH_SETTINGS_KEY, queryFn: () => apiFetch<DispatchSettings>("/api/dispatch/settings") });
  const save = useMutation({
    mutationFn: (patch: Patch) =>
      apiFetch<DispatchSettings>("/api/dispatch/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      }),
    onSuccess: (next) => qc.setQueryData(DISPATCH_SETTINGS_KEY, next),
  });
  const [budget, setBudget] = useState<string | null>(null);
  const [countFrom, setCountFrom] = useState<CountFrom | null>(null);
  const [since, setSince] = useState<string | null>(null);
  const [adminKey, setAdminKey] = useState("");
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  /** The one control being saved: only its button shows a spinner (they used to all spin). */
  const [pending, setPending] = useState<PendingAction | null>(null);

  if (isLoading || !data) return <LoadingState label="Loading Dispatch…" className="py-8" />;

  async function apply(patch: Patch, done: string, action: PendingAction) {
    setPending(action);
    try {
      await save.mutateAsync(patch);
      success(done);
      return true;
    } catch (e) {
      error("Not saved", e instanceof Error ? e.message : undefined);
      return false;
    } finally {
      setPending(null);
    }
  }

  const pct = data.spend.budgetUsd > 0 ? Math.min(100, Math.round((data.spend.spentUsd / data.spend.budgetUsd) * 100)) : 0;
  const budgetValue = budget ?? String(data.budgetUsd);
  const countValue: CountFrom = countFrom ?? (data.budgetSince ? "date" : "month");
  const sinceValue = since ?? data.budgetSince ?? "";

  return (
    <div className="space-y-5">
      <SettingsCard title="The assistant">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="text-sm font-medium text-[var(--text-1)]">Switch Dispatch on for the team</p>
            <p className="mt-1 text-sm text-[var(--text-3)]">
              In the app and in Slack, for everyone with the Dispatch permission. Super Admins can try it while it&apos;s off.
            </p>
          </div>
          <Switch
            checked={data.assistantEnabled}
            disabled={pending === "switch"}
            label="Dispatch for the team"
            onChange={(next) => void apply({ assistantEnabled: next }, next ? "Dispatch is on for the team" : "Dispatch is off for the team", "switch")}
          />
        </div>
      </SettingsCard>

      {data.slack ? <SlackWeek health={data.slack} /> : null}

      <SettingsCard title="AI spend" description="Every AI feature counts, whichever provider it uses, not only Dispatch.">
        <div>
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <span className="text-[var(--text-1)]">
              {formatBudgetUsd(data.spend.spentUsd)} of {formatBudgetUsd(data.spend.budgetUsd)} {data.spend.period.label}
            </span>
            <span className="tabular-nums text-[var(--text-3)]">{pct}%</span>
          </div>
          <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-[var(--surface-2)]" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label="Budget used">
            <div
              className={pct >= 95 ? "h-full bg-[var(--danger-500)]" : pct >= 80 ? "h-full bg-[var(--warning-500)]" : "h-full bg-[var(--brand-700)]"}
              style={{ width: `${pct}%` }}
            />
          </div>
          <p className="mt-1.5 text-xs text-[var(--text-4)]">
            {data.spend.source === "anthropic" && data.spend.billedThrough
              ? `Anthropic's own billing to the end of ${formatDisplayDate(new Date(Date.parse(data.spend.billedThrough) - 86_400_000).toISOString().slice(0, 10))}, plus Foundry's estimate for today.`
              : data.spend.anthropicError
                ? "Anthropic's billing didn't answer, so this is Foundry's estimate for now."
                : "Foundry's estimate from list prices."}{" "}
            {data.spend.otherProvidersUsd ? `Other providers: ${formatBudgetUsd(data.spend.otherProvidersUsd)} (estimated). ` : null}
            Dispatch: {formatBudgetUsd(data.spend.dispatchUsd)} (estimated).
          </p>
          {data.hardStopInForce ? (
            <p className="mt-2 text-xs font-medium text-[var(--danger-700)]" role="status">
              Foundry&apos;s AI is paused for this business: spend has reached the budget. Raise the budget or switch the stop off to turn it back on.
            </p>
          ) : null}
        </div>

        <form
          className="mt-5 space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            const n = Number(budgetValue);
            if (!Number.isFinite(n) || n < 1) return error("Not saved", "The budget must be at least $1.");
            if (countValue === "date" && !sinceValue) return error("Not saved", "Pick the date to count from.");
            void apply({ budgetUsd: n, budgetSince: countValue === "date" ? sinceValue : null }, "Budget saved", "budget").then((ok) => {
              if (ok) {
                setBudget(null);
                setCountFrom(null);
                setSince(null);
              }
            });
          }}
        >
          <div className="grid gap-3 sm:grid-cols-[minmax(0,180px)_minmax(0,1fr)] sm:items-end">
            <label className="block">
              <span className="app-field-label">Budget (US dollars)</span>
              <input className="app-input" inputMode="decimal" value={budgetValue} onChange={(e) => setBudget(e.target.value)} />
            </label>
            <div className="min-w-0">
              <span className="app-field-label">Count spend</span>
              <div className="flex flex-wrap items-center gap-2">
                <Segmented
                  label="Count spend"
                  value={countValue}
                  onChange={setCountFrom}
                  options={[
                    { value: "month", label: "Each month" },
                    { value: "date", label: "From a date" },
                  ]}
                />
                {countValue === "date" ? (
                  <DatePicker
                    value={sinceValue}
                    onChange={(v) => setSince(v)}
                    aria-label="Count spend from"
                    placeholder="Pick a date"
                    max={new Date().toISOString().slice(0, 10)}
                    className="w-[180px]"
                  />
                ) : null}
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-[var(--text-4)]">
              Super Admins are told at 50%, 80% and 95%. {data.budgetHardStop ? "All of Foundry's AI stops at 100%." : "Nothing switches off at 100%."}
            </p>
            <Button type="submit" variant="secondary" size="sm" loading={pending === "budget"}>
              Save budget
            </Button>
          </div>
        </form>

        <div className="mt-5 flex items-start justify-between gap-4 border-t border-[var(--border-2)] pt-4">
          <div className="min-w-0">
            <p className="text-sm font-medium text-[var(--text-1)]">Stop all AI at the budget</p>
            <p className="mt-0.5 text-xs text-[var(--text-3)]">
              Once spend reaches the budget, all of Foundry&apos;s AI stops for this business until you raise it or the next period starts: Dispatch,
              Pulse write-ups, Study, call notes, Docs and the rest. Pulse scans still run, without their write-up.
            </p>
          </div>
          <Switch
            checked={data.budgetHardStop === true}
            disabled={pending === "hard-stop"}
            label="Stop all AI at the budget"
            onChange={(next) =>
              void apply({ budgetHardStop: next }, next ? "All AI will stop at the budget" : "AI won't stop at the budget", "hard-stop")
            }
          />
        </div>

        <div className="mt-5 border-t border-[var(--border-2)] pt-4">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <div className="min-w-0">
              <p className="text-sm font-medium text-[var(--text-1)]">Use Anthropic&apos;s own billing</p>
              <p className="mt-0.5 text-xs text-[var(--text-3)]">With an Admin key, the figures above and their alerts are Anthropic&apos;s, not an estimate.</p>
            </div>
            <div className="flex items-center gap-3">
              <ConnectionStatus
                connected={data.anthropicConnected || data.anthropicKeyFromServer}
                label={data.anthropicKeyFromServer ? "Set on the server" : undefined}
              />
              {data.anthropicConnected && !data.anthropicKeyFromServer ? (
                <Button type="button" variant="secondary" size="sm" onClick={() => setConfirmDisconnect(true)}>
                  Disconnect
                </Button>
              ) : null}
            </div>
          </div>
          {!data.anthropicConnected && !data.anthropicKeyFromServer ? (
            <>
              <form
                className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-end"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!adminKey.trim()) return;
                  void apply({ anthropicAdminKey: adminKey.trim() }, "Anthropic billing connected", "anthropic").then((ok) => ok && setAdminKey(""));
                }}
              >
                <label className="block min-w-0 flex-1">
                  <span className="app-field-label">Admin key</span>
                  <input className="app-input" type="password" autoComplete="off" value={adminKey} onChange={(e) => setAdminKey(e.target.value)} placeholder="sk-ant-admin…" />
                </label>
                <Button type="submit" variant="secondary" size="sm" loading={pending === "anthropic"} disabled={!adminKey.trim()}>
                  Save key
                </Button>
              </form>
              <details className="mt-2 text-xs text-[var(--text-3)]">
                <summary className="cursor-pointer font-medium text-[var(--brand-700)]">How to get one</summary>
                <ol className="mt-1.5 list-decimal space-y-1 pl-5">
                  <li>In the Claude Console, open Settings → Admin keys and make a key. It starts sk-ant-admin.</li>
                  <li>Paste it here. It&apos;s checked with Anthropic, stored encrypted and never shown again.</li>
                  <li>Anthropic can&apos;t report the credit balance, so the budget stays the figure you set above.</li>
                </ol>
              </details>
            </>
          ) : null}
        </div>
      </SettingsCard>

      <Modal open={confirmDisconnect} onClose={() => setConfirmDisconnect(false)} title="Disconnect Anthropic billing?">
        <p className="text-sm text-[var(--text-2)]">
          The budget goes back to Foundry&apos;s estimate. The key can&apos;t be shown again, so you&apos;ll need it, or a new one, to
          connect again.
        </p>
        <div className="mt-5 flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={() => setConfirmDisconnect(false)}>
            Keep
          </Button>
          <Button
            type="button"
            variant="danger"
            loading={pending === "anthropic-off"}
            onClick={() =>
              void apply({ anthropicAdminKey: null }, "Anthropic billing disconnected", "anthropic-off").then((ok) => ok && setConfirmDisconnect(false))
            }
          >
            Disconnect
          </Button>
        </div>
      </Modal>
    </div>
  );
}

/**
 * How Dispatch did in Slack over the last week (§306). Counts and timing only: no question or
 * answer is shown, because chats stay private.
 */
function SlackWeek({ health }: { health: SlackHealth }) {
  const figures: { label: string; value: string; tone?: "warning" }[] = [
    { label: "Asked", value: health.asked.toLocaleString("en-GB") },
    { label: "Answered", value: health.answered.toLocaleString("en-GB") },
    { label: "Couldn't answer", value: health.failed.toLocaleString("en-GB"), tone: health.failed ? "warning" : undefined },
    { label: "Typical reply", value: health.medianMs === null ? "–" : formatLatency(health.medianMs) },
  ];
  return (
    <SettingsCard
      title="In Slack this week"
      description={`Questions asked of Dispatch in Slack over the last ${health.days} days. Counts only: what was asked stays private.`}
    >
      {health.asked === 0 ? (
        <p className="text-sm text-[var(--text-3)]">Nobody has asked in Slack this week.</p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-px overflow-hidden rounded-[10px] border border-[var(--border-2)] bg-[var(--border-2)] sm:grid-cols-4">
            {figures.map((f) => (
              <div key={f.label} className="bg-[var(--surface-0)] px-4 py-3">
                <span
                  className={cn("block text-[22px] font-medium leading-none tabular-nums", f.tone === "warning" ? "text-[var(--warning-text)]" : "text-[var(--text-1)]")}
                  style={{ fontFamily: "var(--font-mono)" }}
                >
                  {f.value}
                </span>
                <span className="mt-1.5 block text-xs text-[var(--text-3)]">{f.label}</span>
              </div>
            ))}
          </div>
          {health.limited ? (
            <p className="mt-2 text-xs text-[var(--text-3)]">
              {health.limited === 1 ? "1 question was" : `${health.limited} questions were`} turned away for coming too fast in one channel.
            </p>
          ) : null}
        </>
      )}
    </SettingsCard>
  );
}
