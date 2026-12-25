"use client";

import { useMemo, useState } from "react";
import { MagnifyingGlassIcon, ChevronDownIcon, ChevronRightIcon } from "@heroicons/react/24/outline";
import { useChecks, useSaveCheck, useCheckStats, type CheckConfigRecord, type CheckStat } from "@/hooks/use-checks";
import { CHECK_CATEGORIES } from "@/server/checks-registry";
import { SettingsCard } from "@/components/settings/settings-card";
import { Switch } from "@/components/ui/switch";
import { Segmented } from "@/components/ui/segmented";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/format";
import { LoadingState } from "@/components/ui/motion/loading-state";

type Show = "all" | "off" | "changed" | "noisy";
type Severity = "" | "WARN" | "FAIL";

const SEVERITY_LABELS: Record<string, string> = {
  WARN: "Warning",
  FAIL: "Failure",
};

/** The Curator's per-check signal, in words. `noisy` is the one the Noisy filter shows. */
const SIGNAL: Record<string, { label: string; title: string; tone: "neutral" | "danger" }> = {
  dead: { label: "Never fires", title: "Not seen in any scan in the last 180 days", tone: "neutral" },
  always_pass: { label: "Passes every time", title: "Runs often and passes every time, so it tells you little", tone: "neutral" },
  noisy: { label: "Fails every time", title: "Runs often and fails every time, so it is probably set wrong", tone: "danger" },
};

function errorText(e: unknown): string | undefined {
  return e instanceof Error ? e.message : undefined;
}

function isChanged(c: CheckConfigRecord): boolean {
  return c.isCustom || c.labelOverride !== null || c.severityOverride !== null;
}

export function ChecksPanel() {
  const { data: checks = [], isLoading } = useChecks();
  const { data: stats = {} } = useCheckStats();
  const [search, setSearch] = useState("");
  const [show, setShow] = useState<Show>("all");
  const [filterCategory, setFilterCategory] = useState("all");
  const [expandedCategories, setExpandedCategories] = useState<Set<string>>(new Set());
  // The key, not a snapshot: the editor reads the live record, so it never shows stale values.
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const editing = checks.find((c) => c.checkKey === editingKey) ?? null;

  const isNoisy = (c: CheckConfigRecord) => stats[c.checkKey]?.signal === "noisy";
  const counts = {
    all: checks.length,
    off: checks.filter((c) => !c.enabled).length,
    changed: checks.filter(isChanged).length,
    noisy: checks.filter(isNoisy).length,
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return checks.filter((c) => {
      if (show === "off" && c.enabled) return false;
      if (show === "changed" && !isChanged(c)) return false;
      if (show === "noisy" && stats[c.checkKey]?.signal !== "noisy") return false;
      if (filterCategory !== "all" && c.category !== filterCategory) return false;
      if (!q) return true;
      return (
        c.checkKey.toLowerCase().includes(q) ||
        c.label.toLowerCase().includes(q) ||
        (c.labelOverride ?? "").toLowerCase().includes(q) ||
        c.category.toLowerCase().includes(q)
      );
    });
  }, [checks, stats, search, show, filterCategory]);

  const grouped = useMemo(() => {
    const map = new Map<string, CheckConfigRecord[]>();
    for (const c of filtered) {
      if (!map.has(c.category)) map.set(c.category, []);
      map.get(c.category)!.push(c);
    }
    return map;
  }, [filtered]);

  function toggleCategory(cat: string) {
    setExpandedCategories((prev) => {
      const next = new Set(prev);
      if (next.has(cat)) next.delete(cat);
      else next.add(cat);
      return next;
    });
  }

  // A search, a filter or one category is a short list: open every group it matches.
  const openAll = search.trim() !== "" || show !== "all" || filterCategory !== "all";

  if (isLoading) {
    return <LoadingState label="Loading checks…" className="py-8" />;
  }

  return (
    <SettingsCard
      title="Checks"
      description="A check you switch off still runs, but is marked Not tested and left out of the score. Checks marked Off by default are left out of scans unless you switch them on."
    >
      <div className="space-y-5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[200px] flex-1">
            <MagnifyingGlassIcon className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[var(--text-3)]" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search checks…"
              aria-label="Search checks"
              className="app-input pl-9"
            />
          </div>
          <select
            value={filterCategory}
            onChange={(e) => setFilterCategory(e.target.value)}
            aria-label="Category"
            className="app-select w-full sm:w-auto"
          >
            <option value="all">All categories</option>
            {CHECK_CATEGORIES.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>
          <div className="max-w-full overflow-x-auto">
            <Segmented<Show>
              label="Show"
              value={show}
              onChange={setShow}
              options={[
                { value: "all", label: "All", count: counts.all },
                { value: "off", label: "Off", count: counts.off },
                { value: "changed", label: "Customised", count: counts.changed },
                { value: "noisy", label: "Noisy", count: counts.noisy },
              ]}
            />
          </div>
        </div>

        <div>
          {Array.from(grouped.entries()).map(([category, catChecks]) => {
            const isExpanded = openAll || expandedCategories.has(category);
            const onCount = catChecks.filter((c) => c.enabled).length;

            return (
              <div key={category} className="border-b border-[var(--border-2)] last:border-b-0">
                <button
                  type="button"
                  onClick={() => toggleCategory(category)}
                  aria-expanded={isExpanded}
                  disabled={openAll}
                  className="flex w-full items-center gap-2 py-2.5 text-left disabled:cursor-default"
                >
                  {isExpanded ? (
                    <ChevronDownIcon className="size-4 shrink-0 text-[var(--text-3)]" />
                  ) : (
                    <ChevronRightIcon className="size-4 shrink-0 text-[var(--text-3)]" />
                  )}
                  <span className="min-w-0 flex-1 text-sm font-semibold text-[var(--text-1)]">{category}</span>
                  <span className="shrink-0 text-xs tabular-nums text-[var(--text-3)]">
                    {onCount} of {catChecks.length} on
                  </span>
                </button>

                {isExpanded ? (
                  <ul className="mb-2 divide-y divide-[var(--border-3)] border-t border-[var(--border-3)]">
                    {catChecks.map((check) => (
                      <CheckRow
                        key={check.checkKey}
                        check={check}
                        stat={stats[check.checkKey]}
                        onEdit={() => setEditingKey(check.checkKey)}
                      />
                    ))}
                  </ul>
                ) : null}
              </div>
            );
          })}

          {grouped.size === 0 ? (
            <p className="py-8 text-center text-sm text-[var(--text-3)]">No checks match.</p>
          ) : null}
        </div>
      </div>

      {editing ? <CheckEditor key={editing.checkKey} check={editing} onClose={() => setEditingKey(null)} /> : null}
    </SettingsCard>
  );
}

function Chip({ children, tone = "neutral", title }: { children: React.ReactNode; tone?: "neutral" | "danger" | "warning"; title?: string }) {
  return (
    <span
      title={title}
      className={cn(
        "inline-flex shrink-0 items-center rounded-[4px] border px-1.5 py-0.5 text-[11px] font-medium",
        tone === "danger" && "border-[var(--danger-200)] bg-[var(--danger-50)] text-[var(--danger-700)]",
        tone === "warning" && "border-[var(--border-2)] bg-[var(--warning-50)] text-[var(--text-1)]",
        tone === "neutral" && "border-[var(--border-2)] bg-[var(--surface-1)] text-[var(--text-2)]",
      )}
    >
      {children}
    </span>
  );
}

function CheckRow({ check, stat, onEdit }: { check: CheckConfigRecord; stat?: CheckStat; onEdit: () => void }) {
  const saveCheck = useSaveCheck();
  const { success, error } = useToast();
  const renamed = check.labelOverride !== null;
  const displayLabel = check.labelOverride ?? check.label;
  const signal = stat?.signal ? SIGNAL[stat.signal] : undefined;

  async function toggle(next: boolean) {
    try {
      await saveCheck.mutateAsync({ checkKey: check.checkKey, enabled: next });
      success(next ? "Check switched on" : "Check switched off", displayLabel);
    } catch (e) {
      error(`Couldn't switch the check ${next ? "on" : "off"}`, errorText(e));
    }
  }

  return (
    <li className="flex items-center gap-3">
      <button type="button" onClick={onEdit} className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1 py-2.5 pl-6 text-left">
        <span className={cn("min-w-0 text-sm", check.enabled ? "text-[var(--text-1)]" : "text-[var(--text-3)]")}>
          {displayLabel}
        </span>
        {check.isCustom ? <Chip>Added</Chip> : null}
        {renamed ? <Chip title={`Was: ${check.label}`}>Renamed</Chip> : null}
        {check.severityOverride ? (
          <Chip tone={check.severityOverride === "FAIL" ? "danger" : "warning"}>
            As {SEVERITY_LABELS[check.severityOverride]?.toLowerCase() ?? check.severityOverride}
          </Chip>
        ) : null}
        {check.defaultOff ? (
          <Chip title={check.enabled ? "Usually off. You have switched it on." : "Left out of scans unless you switch it on"}>Off by default</Chip>
        ) : signal ? (
          <Chip tone={signal.tone} title={signal.title}>
            {signal.label}
          </Chip>
        ) : stat && stat.fireCount > 0 ? (
          <span className="text-[11px] tabular-nums text-[var(--text-4)]" title="Times it ran in the last 180 days">
            Ran {stat.fireCount}×
          </span>
        ) : null}
      </button>
      <Switch
        checked={check.enabled}
        disabled={saveCheck.isPending}
        label={`${displayLabel} on`}
        onChange={(next) => void toggle(next)}
      />
    </li>
  );
}

function CheckEditor({ check, onClose }: { check: CheckConfigRecord; onClose: () => void }) {
  const saveCheck = useSaveCheck();
  const { success, error } = useToast();
  const [label, setLabel] = useState(check.labelOverride ?? "");
  const [severity, setSeverity] = useState<Severity>((check.severityOverride as Severity | null) ?? "");
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  const nextLabel = label.trim() || null;
  const isDirty = nextLabel !== check.labelOverride || (severity || null) !== check.severityOverride;

  function requestClose() {
    if (confirmDiscard) setConfirmDiscard(false);
    else if (isDirty) setConfirmDiscard(true);
    else onClose();
  }

  async function handleSave() {
    try {
      await saveCheck.mutateAsync({
        checkKey: check.checkKey,
        labelOverride: nextLabel,
        severityOverride: severity || null,
      });
      success("Check saved", nextLabel ?? check.label);
      onClose();
    } catch (e) {
      error("Couldn't save the check", errorText(e));
    }
  }

  return (
    <Modal open onClose={requestClose} title="Edit check" panelClassName="w-full max-w-md">
      <div className="space-y-5 px-5 py-4">
        <div>
          <p className="text-sm font-semibold text-[var(--text-1)]">{check.labelOverride ?? check.label}</p>
          <p className="mt-0.5 text-xs text-[var(--text-3)]">{check.category}</p>
        </div>

        <div>
          <label htmlFor="check-label" className="app-field-label">
            Name in reports
          </label>
          <input
            id="check-label"
            type="text"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder={check.label}
            className="app-input"
          />
          <p className="mt-1 text-xs text-[var(--text-3)]">Leave empty to use the built-in name.</p>
        </div>

        <div>
          <p className="app-field-label">Report its issues as</p>
          <Segmented<Severity>
            label="Report its issues as"
            value={severity}
            onChange={setSeverity}
            options={[
              { value: "", label: "Default" },
              { value: "WARN", label: "Warning" },
              { value: "FAIL", label: "Failure" },
            ]}
          />
          {/* Re-grades only an issue the check already found; a PASS is never touched. */}
          <p className="mt-1.5 text-xs text-[var(--text-3)]">Changes how a found issue is graded. A pass stays a pass.</p>
        </div>
      </div>

      {confirmDiscard ? (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-2)] px-5 py-3">
          <p className="text-sm text-[var(--text-1)]">Discard your changes?</p>
          <div className="flex gap-2">
            <Button type="button" variant="secondary" onClick={() => setConfirmDiscard(false)}>
              Keep editing
            </Button>
            <Button type="button" variant="danger" onClick={onClose}>
              Discard
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex justify-end gap-2 border-t border-[var(--border-2)] px-5 py-3">
          <Button type="button" variant="secondary" onClick={requestClose}>
            Cancel
          </Button>
          <Button type="button" variant="primary" loading={saveCheck.isPending} disabled={!isDirty} onClick={() => void handleSave()}>
            Save
          </Button>
        </div>
      )}
    </Modal>
  );
}
