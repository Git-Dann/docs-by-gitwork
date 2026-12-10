"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SettingsCard } from "@/components/settings/settings-card";
import { SavedIndicator } from "@/components/settings/saved-indicator";
import { CheckCircleIcon } from "@heroicons/react/24/solid";
import { useTheme, type ThemeMode } from "@/components/providers/theme-provider";
import { ThemeSoundToggle } from "@/components/theme-toggle";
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
 * A small picture of Foundry in a given look: a sidebar, a header bar and three cards. The
 * colours are the look's own, written out, because the point is to show a theme other than
 * the one on screen (tokens would only ever draw the current one).
 */
type Look = { page: string; rail: string; card: string; line: string; accent: string; snow?: boolean; glow?: string };
const LOOKS: Record<string, Look> = {
  light: { page: "#F5F6F8", rail: "#FFFFFF", card: "#FFFFFF", line: "#E3E6EB", accent: "#2563EB" },
  dark: { page: "#0B1220", rail: "#111A2E", card: "#16213A", line: "#24314F", accent: "#60A5FA" },
  off: { page: "#F5F6F8", rail: "#FFFFFF", card: "#FFFFFF", line: "#E3E6EB", accent: "#2563EB" },
  halloween: { page: "#140F1F", rail: "#1C1530", card: "#231A3A", line: "#3A2C5C", accent: "#F97316", glow: "#F9731633" },
  christmas: { page: "#F7F4F2", rail: "#FFFFFF", card: "#FFFFFF", line: "#EADFDB", accent: "#C0262D", snow: true },
};

function Preview({ look, split }: { look: Look; split?: Look }) {
  const half = (l: Look, clip?: string) => (
    <div className="absolute inset-0" style={{ background: l.page, clipPath: clip }}>
      <div className="absolute inset-y-0 left-0 w-[22%]" style={{ background: l.rail, borderRight: `1px solid ${l.line}` }}>
        <div className="mx-2 mt-2 h-1.5 w-1/2 rounded-sm" style={{ background: l.accent }} />
        {[0, 1, 2].map((i) => (
          <div key={i} className="mx-2 mt-1.5 h-1 rounded-sm" style={{ background: l.line }} />
        ))}
      </div>
      <div className="absolute left-[26%] right-2 top-2 h-2.5 rounded-sm" style={{ background: l.card, border: `1px solid ${l.line}` }} />
      <div className="absolute bottom-2 left-[26%] right-2 top-6 grid grid-cols-3 gap-1.5">
        {[0, 1, 2].map((i) => (
          <div key={i} className="relative rounded-[3px]" style={{ background: l.card, border: `1px solid ${l.line}`, boxShadow: l.glow ? `0 0 10px ${l.glow}` : undefined }}>
            {l.snow ? <div className="absolute inset-x-0 -top-px h-1 rounded-t-[3px] bg-white" /> : null}
            <div className="mx-1.5 mt-2 h-1 w-2/3 rounded-sm" style={{ background: i === 0 ? l.accent : l.line }} />
          </div>
        ))}
      </div>
      {l.snow
        ? [12, 34, 58, 71, 88, 47, 22].map((x, i) => (
            <span key={i} className="absolute h-1 w-1 rounded-full bg-white shadow-[0_0_0_0.5px_#00000014]" style={{ left: `${x}%`, top: `${(i * 37) % 80 + 6}%` }} />
          ))
        : null}
    </div>
  );
  return (
    <div aria-hidden className="relative h-[92px] overflow-hidden rounded-[8px] border border-[var(--border-1)]">
      {half(look)}
      {split ? half(split, "polygon(55% 0, 100% 0, 100% 100%, 45% 100%)") : null}
    </div>
  );
}

/** A choice drawn as a picture: the preview, its name and one line. The chosen one is outlined. */
function Choice({
  selected,
  label,
  description,
  preview,
  onPick,
  disabled,
}: {
  selected: boolean;
  label: string;
  description: string;
  preview: React.ReactNode;
  onPick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      disabled={disabled}
      onClick={onPick}
      className={`flex flex-col gap-2.5 rounded-[12px] border bg-[var(--surface-0)] p-2.5 text-left transition disabled:opacity-60 ${
        selected
          ? "border-[var(--brand-500)] ring-2 ring-[var(--brand-100)]"
          : "border-[var(--border-1)] hover:border-[var(--border-3,var(--border-2))]"
      }`}
    >
      {preview}
      <span className="px-0.5 pb-0.5">
        <span className="flex items-center gap-1.5 text-sm font-medium text-[var(--text-1)]">
          {label}
          {selected ? <CheckCircleIcon aria-hidden className="h-4 w-4 text-[var(--brand-600)]" /> : null}
        </span>
        <span className="mt-0.5 block text-[12px] leading-[18px] text-[var(--text-3)]">{description}</span>
      </span>
    </button>
  );
}

const MODES: { id: ThemeMode; label: string; description: string }[] = [
  { id: "light", label: "Light", description: "Always light." },
  { id: "system", label: "System", description: "Follows your computer: light by day, dark if it's set to." },
  { id: "dark", label: "Dark", description: "Always dark." },
];

/**
 * Settings → Appearance (Admins and Super Admins). Two choices, each drawn as pictures rather
 * than a row of words: your own light or dark mode (this browser, the same as the switch in your
 * profile menu), and one seasonal theme for the whole workspace. The theme saves on change; the
 * theme provider re-reads it.
 */
export function AppearancePanel() {
  return (
    <div className="space-y-8">
      <YourMode />
      <SeasonalTheme />
    </div>
  );
}

function YourMode() {
  const { mode, setMode, halloween } = useTheme();
  return (
    <SettingsCard
      title="Your mode"
      description={halloween ? "Halloween is always dark, so this applies once it's off. Just for you, on this browser." : "Just for you, on this browser. The switch in your profile menu does the same."}
      right={<ThemeSoundToggle />}
    >
      <div role="radiogroup" aria-label="Your mode" className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {MODES.map((m) => (
          <Choice
            key={m.id}
            selected={mode === m.id}
            label={m.label}
            description={m.description}
            preview={<Preview look={m.id === "dark" ? LOOKS.dark : LOOKS.light} split={m.id === "system" ? LOOKS.dark : undefined} />}
            onPick={() => setMode(m.id)}
          />
        ))}
      </div>
    </SettingsCard>
  );
}

function SeasonalTheme() {  const qc = useQueryClient();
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
  const options = [
    { id: OFF, label: "Off", description: "Foundry looks as it always does." },
    ...SEASONAL_THEMES.map((t) => ({ id: t.id, label: t.label, description: t.description })),
  ];
  const pick = (next: string) => {
    if (next === value || save.isPending) return;
    save.mutate(next === OFF ? { enabled: false, theme: lastTheme } : { enabled: true, theme: next });
  };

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
        <div role="radiogroup" aria-label="Seasonal theme" className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {options.map((o) => (
            <Choice
              key={o.id}
              selected={value === o.id}
              label={o.label}
              description={o.description}
              preview={<Preview look={LOOKS[o.id] ?? LOOKS.off} />}
              onPick={() => pick(o.id)}
              disabled={save.isPending}
            />
          ))}
        </div>
      )}
    </SettingsCard>
  );
}
