"use client";

/**
 * The one layout behind Settings → Curator and Settings → Foreman.
 *
 * They are the same kind of thing (a scheduled agent with an on/off, a couple of thresholds, a
 * "run it now" and a history) and used to be two near-copies of the same page, each with its own
 * drift. The order is the order of the job:
 *
 *   1. Status    — is it on (the switch, saved at once), when it runs next, run it now, last run.
 *   2. Settings  — other on/offs as switches (saved at once); the numbers, with their own Save.
 *   3. …whatever the agent needs in between (Curator's suggestions, Foreman's hidden findings).
 *   4. Recent runs.
 */

import { useState } from "react";
import { SettingsCard } from "@/components/settings/settings-card";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";

export function fmtDate(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

/** A run's mode, in words. `dry_run` is shared; the rest are each agent's own. */
export function runModeLabel(mode: string): string {
  switch (mode) {
    case "dry_run":
      return "Dry run";
    case "consolidate":
      return "Run with AI review";
    case "prune":
    case "scan":
      return "Run";
    default:
      return "Run";
  }
}

export function runStatusLabel(status: string): string {
  switch (status) {
    case "succeeded":
      return "Finished";
    case "running":
      return "Running";
    case "failed":
      return "Failed";
    default:
      return status.charAt(0).toUpperCase() + status.slice(1).replace(/_/g, " ");
  }
}

export interface Fact {
  label: string;
  value: number | string;
}

/** Numbers from a run, as a plain definition list: no tiles, no boxes. */
export function FactList({ facts }: { facts: Fact[] }) {
  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4">
      {facts.map((f) => (
        <div key={f.label} className="min-w-0">
          <dt className="text-xs text-[var(--text-3)]">{f.label}</dt>
          <dd className="mt-0.5 text-base font-semibold tabular-nums text-[var(--text-1)]">{f.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export interface SwitchSetting {
  key: string;
  label: string;
  description: string;
  checked: boolean;
}

export interface NumberSetting {
  key: string;
  label: string;
  value: number;
  min?: number;
  /** The API's own ceiling (src/server/validators.ts), so a bad value is caught here, not as a 400. */
  max: number;
}

export interface RunRow {
  id: string;
  when: string;
  summary: string;
  action?: React.ReactNode;
}

export function AutomationPanel({
  name,
  description,
  enabled,
  schedule,
  onSetEnabled,
  onRun,
  lastRun,
  noRunsText,
  switches,
  onSetSwitch,
  numbers,
  onSaveNumbers,
  runs,
  children,
}: {
  /** "Curator" / "Foreman": used in the switch's name and the toasts. */
  name: string;
  /** One line: what it does. */
  description: string;
  enabled: boolean;
  /** "Weekly. Next run 12 Dec, 09:00." — shown while it's on. */
  schedule: string;
  onSetEnabled: (next: boolean) => Promise<unknown>;
  onRun: (dryRun: boolean) => Promise<unknown>;
  lastRun: { facts: Fact[]; note: string } | null;
  noRunsText: string;
  switches: SwitchSetting[];
  onSetSwitch: (key: string, next: boolean) => Promise<unknown>;
  numbers: NumberSetting[];
  onSaveNumbers: (values: Record<string, number>) => Promise<unknown>;
  runs: RunRow[];
  /** Sections between Settings and Recent runs. */
  children?: React.ReactNode;
}) {
  const { success, error } = useToast();
  const [running, setRunning] = useState<"now" | "dry" | null>(null);
  const [pendingSwitch, setPendingSwitch] = useState<string | null>(null);

  async function run(dryRun: boolean) {
    setRunning(dryRun ? "dry" : "now");
    try {
      await onRun(dryRun);
      success(dryRun ? "Dry run finished. Nothing was changed." : `${name} run finished`);
    } catch (e) {
      error(`${name} run failed`, e instanceof Error ? e.message : undefined);
    } finally {
      setRunning(null);
    }
  }

  async function setEnabled(next: boolean) {
    setPendingSwitch("enabled");
    try {
      await onSetEnabled(next);
      success(next ? `${name} is on` : `${name} is off`);
    } catch (e) {
      error(`Couldn't switch ${name} ${next ? "on" : "off"}`, e instanceof Error ? e.message : undefined);
    } finally {
      setPendingSwitch(null);
    }
  }

  async function setSwitch(s: SwitchSetting, next: boolean) {
    setPendingSwitch(s.key);
    try {
      await onSetSwitch(s.key, next);
      success(`${s.label} ${next ? "on" : "off"}`);
    } catch (e) {
      error(`Couldn't change ${s.label}`, e instanceof Error ? e.message : undefined);
    } finally {
      setPendingSwitch(null);
    }
  }

  return (
    <div className="space-y-8">
      <SettingsCard
        title="Status"
        description={description}
        right={
          <>
            <span className="text-xs text-[var(--text-3)]">{enabled ? "On" : "Off"}</span>
            <Switch
              checked={enabled}
              disabled={pendingSwitch === "enabled"}
              label={`Run ${name} on a schedule`}
              onChange={(next) => void setEnabled(next)}
            />
          </>
        }
      >
        <div className="space-y-5">
          <p className="text-sm text-[var(--text-2)]">
            {enabled ? schedule : "Off. It only runs when you press Run now."}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="primary" loading={running === "now"} disabled={running !== null} onClick={() => void run(false)}>
              Run now
            </Button>
            <Button type="button" variant="secondary" loading={running === "dry"} disabled={running !== null} onClick={() => void run(true)}>
              Dry run
            </Button>
          </div>
          {lastRun ? (
            <div className="space-y-3">
              <FactList facts={lastRun.facts} />
              <p className="text-xs text-[var(--text-3)]">{lastRun.note}</p>
            </div>
          ) : (
            <p className="text-sm text-[var(--text-3)]">{noRunsText}</p>
          )}
        </div>
      </SettingsCard>

      <SettingsCard title="Settings">
        <div className="space-y-5">
          {switches.length > 0 ? (
            <ul className="divide-y divide-[var(--border-2)]">
              {switches.map((s) => (
                <li key={s.key} className="flex items-start justify-between gap-4 py-3 first:pt-0">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-[var(--text-1)]">{s.label}</p>
                    <p className="mt-0.5 text-sm text-[var(--text-3)]">{s.description}</p>
                  </div>
                  <Switch
                    checked={s.checked}
                    disabled={pendingSwitch === s.key}
                    label={s.label}
                    onChange={(next) => void setSwitch(s, next)}
                  />
                </li>
              ))}
            </ul>
          ) : null}
          <NumberFields name={name} fields={numbers} onSave={onSaveNumbers} />
        </div>
      </SettingsCard>

      {children}

      <SettingsCard title="Recent runs">
        {runs.length === 0 ? (
          <p className="text-sm text-[var(--text-3)]">No runs yet.</p>
        ) : (
          <ul className="divide-y divide-[var(--border-2)]">
            {runs.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2.5 first:pt-0">
                <span className="min-w-0 text-sm">
                  <span className="text-[var(--text-1)]">{r.when}</span>
                  <span className="text-[var(--text-3)]"> · {r.summary}</span>
                </span>
                {r.action ?? null}
              </li>
            ))}
          </ul>
        )}
      </SettingsCard>
    </div>
  );
}

/** The numbers: one small form with one Save, beside the fields it saves. */
function NumberFields({
  name,
  fields,
  onSave,
}: {
  name: string;
  fields: NumberSetting[];
  onSave: (values: Record<string, number>) => Promise<unknown>;
}) {
  const { success, error } = useToast();
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  const valueOf = (f: NumberSetting) => draft[f.key] ?? String(f.value);
  const parsed = fields.map((f) => ({ f, n: Number.parseInt(valueOf(f), 10) }));
  const firstInvalid = parsed.find(({ f, n }) => Number.isNaN(n) || n < (f.min ?? 1) || n > f.max)?.f;
  const invalid = firstInvalid !== undefined;
  const dirty = parsed.some(({ f, n }) => n !== f.value);

  async function save() {
    setSaving(true);
    try {
      await onSave(Object.fromEntries(parsed.map(({ f, n }) => [f.key, n])));
      setDraft({});
      success(`${name} settings saved`);
    } catch (e) {
      error(`Couldn't save ${name} settings`, e instanceof Error ? e.message : undefined);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        {fields.map((f) => (
          <div key={f.key} className="min-w-0">
            <label htmlFor={`automation-${f.key}`} className="app-field-label">
              {f.label}
            </label>
            <input
              id={`automation-${f.key}`}
              type="number"
              inputMode="numeric"
              min={f.min ?? 1}
              max={f.max}
              value={valueOf(f)}
              onChange={(e) => setDraft((d) => ({ ...d, [f.key]: e.target.value }))}
              className="app-input"
            />
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center justify-end gap-3">
        {firstInvalid ? (
          <p className="text-xs text-[var(--danger-500)]">
            {firstInvalid.label}: use {firstInvalid.min ?? 1} to {firstInvalid.max}.
          </p>
        ) : null}
        <Button type="button" variant="primary" loading={saving} disabled={!dirty || invalid} onClick={() => void save()}>
          Save
        </Button>
      </div>
    </div>
  );
}
