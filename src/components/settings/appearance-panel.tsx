"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SettingsCard } from "@/components/settings/settings-card";
import { SavedIndicator } from "@/components/settings/saved-indicator";
import { Segmented } from "@/components/ui/segmented";
import { useToast } from "@/components/ui/toast";
import {
  DEFAULT_SEASONAL_THEME,
  SEASONAL_CHANGED_EVENT,
  SEASONAL_THEMES,
  type SeasonalThemeSetting,
} from "@/lib/seasonal-themes";

const KEY = ["settings", "seasonal-theme"];

async function readSetting(): Promise<SeasonalThemeSetting> {
  const res = await fetch("/api/settings/seasonal-theme", { credentials: "same-origin" });
  if (!res.ok) throw new Error("Couldn't read the seasonal theme.");
  return res.json();
}

async function saveSetting(input: { enabled: boolean; theme: string }): Promise<SeasonalThemeSetting> {
  const res = await fetch("/api/settings/seasonal-theme", {
    method: "PUT",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.error ?? "Couldn't save the seasonal theme.");
  return body as SeasonalThemeSetting;
}

const OFF = "off";

/**
 * Settings → Appearance (Admins and Super Admins). One seasonal theme for the whole workspace,
 * chosen in one control: Off or a theme. Saves on change; the theme provider re-reads it.
 */
export function AppearancePanel() {
  const qc = useQueryClient();
  const toast = useToast();
  const { data, isLoading, isError } = useQuery({ queryKey: KEY, queryFn: readSetting });
  const save = useMutation({
    mutationFn: saveSetting,
    onSuccess: (next) => {
      qc.setQueryData(KEY, next);
      window.dispatchEvent(new Event(SEASONAL_CHANGED_EVENT));
      const label = SEASONAL_THEMES.find((t) => t.id === next.active)?.label;
      toast.success(label ? `${label} theme on` : "Seasonal theme off");
    },
    onError: (err) => toast.error("Couldn't change the theme", err instanceof Error ? err.message : "Try again."),
  });

  // While a save is in flight, show what was picked rather than snapping back to the old value.
  const shown = save.isPending && save.variables ? save.variables : data;
  const lastTheme = data?.theme ?? DEFAULT_SEASONAL_THEME;
  const value = shown?.enabled ? shown.theme : OFF;
  const chosen = SEASONAL_THEMES.find((t) => t.id === value);
  const options = [{ value: OFF, label: "Off" }, ...SEASONAL_THEMES.map((t) => ({ value: t.id, label: t.label }))];

  return (
    <SettingsCard
      title="Seasonal theme"
      description="For everyone in the workspace. Client pages and sign-in are never themed."
      right={<SavedIndicator mutation={save} />}
    >
      {isLoading ? (
        <p className="text-[13px] text-[var(--text-4)]">Loading…</p>
      ) : isError ? (
        <p className="text-[13px] text-[var(--danger-500)]">Couldn&apos;t read the seasonal theme.</p>
      ) : (
        <div className="flex flex-col gap-2">
          <Segmented
            label="Seasonal theme"
            options={options}
            value={value}
            onChange={(next) => {
              if (next === value || save.isPending) return;
              save.mutate(next === OFF ? { enabled: false, theme: lastTheme } : { enabled: true, theme: next });
            }}
            className="self-start"
          />
          <p className="text-[13px] text-[var(--text-3)]">{chosen ? chosen.description : "Foundry looks as it always does."}</p>
        </div>
      )}
    </SettingsCard>
  );
}
