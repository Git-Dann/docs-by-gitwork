"use client";

/**
 * Settings → Knowledge base (Super Admins, §244): Dispatch's second brain on one page. Dan, 9 Dec
 * 2026: "a knowledge base… an ingest diagram, table and structure of how this is all connected
 * and working, and when it was last synced, where its integrations are… add more/less
 * integrations… a data pool".
 *
 *  01 How it fits together: sources on the left, synced ones into Foundry, live ones straight to
 *     Dispatch, and where Dispatch answers. Each line is coloured by the source's state.
 *  02 Sources: what each covers, how it's read, its state, what's in it, last used or synced, and
 *     a switch (Foundry itself can't be switched off).
 *  03 Connect more: where to set up each source that isn't fully connected.
 */

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowTopRightOnSquareIcon } from "@heroicons/react/24/outline";
import {
  siAirtable,
  siAsana,
  siClickup,
  siConfluence,
  siDropbox,
  siHubspot,
  siIntercom,
  siLinear,
  siLoom,
  siMiro,
  siNotion,
  siTrello,
  siXero,
  siZoom,
  type SimpleIcon,
} from "simple-icons";
import { Segmented } from "@/components/ui/segmented";
import { KnowledgeLibrary } from "@/components/settings/knowledge-library";
import { PLANNED_SOURCES } from "@/lib/dispatch/sources";
import { brandFill } from "@/lib/platform-icons";
import { SettingsCard } from "@/components/settings/settings-card";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { LoadingState } from "@/components/ui/motion/loading-state";
import { apiFetch } from "@/lib/api";
import { cn, formatRelative } from "@/lib/format";
import type { KnowledgeStatus, SourceStatus } from "@/server/dispatch/assistant/knowledge";

const KEY = ["dispatch-knowledge"];
const MONO = { fontFamily: "var(--font-mono)" } as const;

/** A source's colour on the diagram and its dot in the table. */
function toneOf(s: Pick<SourceStatus, "enabled" | "state">): "on" | "partly" | "off" {
  if (!s.enabled || s.state === "setup") return "off";
  return s.state === "partly" ? "partly" : "on";
}
const TONE_STROKE = { on: "var(--brand-600)", partly: "var(--warning-500)", off: "var(--text-4)" } as const;
const TONE_DOT = { on: "bg-[var(--success-500)]", partly: "bg-[var(--warning-500)]", off: "bg-[var(--border-1)]" } as const;
const TONE_WORD = { on: "Working", partly: "Partly connected", off: "Off or not set up" } as const;

type Tab = "overview" | "library";

/** Overview (how it fits together, every source, what's left to connect) and the Library of uploads (§245). */
export function KnowledgeBasePanel() {
  const [tab, setTab] = useState<Tab>("overview");
  // ?tab=library opens on the Library (the Uploaded files source links there). Read once on mount,
  // not with useSearchParams, so the page needn't sit in a Suspense boundary.
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("tab") === "library") setTab("library");
  }, []);
  function choose(next: Tab) {
    setTab(next);
    const url = new URL(window.location.href);
    if (next === "library") url.searchParams.set("tab", "library");
    else url.searchParams.delete("tab");
    window.history.replaceState(null, "", url);
  }
  return (
    <div className="space-y-5">
      <Segmented
        label="Knowledge base view"
        value={tab}
        onChange={choose}
        options={[
          { value: "overview", label: "Overview" },
          { value: "library", label: "Library" },
        ]}
      />
      {tab === "library" ? <KnowledgeLibrary /> : <KnowledgeOverview />}
    </div>
  );
}

function KnowledgeOverview() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [saving, setSaving] = useState<string | null>(null);
  const q = useQuery({ queryKey: KEY, queryFn: () => apiFetch<KnowledgeStatus>("/api/dispatch/knowledge"), staleTime: 60_000 });

  async function toggle(id: string, on: boolean) {
    if (!q.data) return;
    const off = q.data.sources.filter((s) => (s.id === id ? !on : !s.enabled) && s.canSwitchOff).map((s) => s.id);
    setSaving(id);
    try {
      await apiFetch("/api/dispatch/settings", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ disabledSources: off }) });
      await queryClient.invalidateQueries({ queryKey: KEY });
      const label = q.data.sources.find((s) => s.id === id)?.label ?? id;
      toast.success(on ? `${label} is on for Dispatch` : `${label} is off for Dispatch`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "That didn't save.");
    } finally {
      setSaving(null);
    }
  }

  if (q.isLoading) return <LoadingState label="Checking every source…" variant="block" />;
  if (q.error || !q.data) {
    return (
      <SettingsCard number="01" title="Knowledge base">
        <p className="text-sm text-[var(--text-3)]">{q.error instanceof Error ? q.error.message : "The knowledge base didn't load."}</p>
      </SettingsCard>
    );
  }
  const { sources, checkedAt } = q.data;
  const needsSetup = sources.filter((s) => s.state !== "ready");

  return (
    <div className="space-y-5">
      <SettingsCard number="01" title="How it fits together">
        <p className="text-sm text-[var(--text-3)]">
          Dispatch reads these when someone asks, as that person, so it only ever sees what they can. Meeting notes and Pulse
          scans come into Foundry on their own first; everything else is read live. Admins and Super Admins reach all of it.
        </p>
        <p className="mb-4 mt-1.5 text-xs text-[var(--text-4)]">
          Checked {formatRelative(checkedAt)} ·{" "}
          <button type="button" className="underline-offset-2 hover:underline" onClick={() => void q.refetch()}>
            check again
          </button>
        </p>
        <IngestDiagram sources={sources} />
        <div className="mt-3 flex flex-wrap gap-4 text-xs text-[var(--text-3)]">
          {(["on", "partly", "off"] as const).map((t) => (
            <span key={t} className="inline-flex items-center gap-1.5">
              <span aria-hidden className={cn("h-2 w-2 rounded-full", TONE_DOT[t])} />
              {TONE_WORD[t]}
            </span>
          ))}
        </div>
      </SettingsCard>

      <SettingsCard number="02" title="Sources" right={<span className="text-xs text-[var(--text-3)]">{sources.filter((s) => s.enabled).length} of {sources.length} on</span>}>
        <ul className="divide-y divide-[var(--border-2)]">
          {sources.map((s) => {
            const tone = toneOf(s);
            const when = s.how === "synced" ? s.lastSyncedAt : s.lastUsedAt;
            return (
              <li key={s.id} className="grid gap-3 py-4 first:pt-0 last:pb-0 md:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1fr)_auto] md:items-start">
                <div className="min-w-0">
                  <p className="flex items-center gap-2 text-sm font-medium text-[var(--text-1)]">
                    <span aria-hidden className={cn("h-2 w-2 shrink-0 rounded-full", TONE_DOT[tone])} />
                    {s.label}
                    <span className="rounded-[4px] bg-[var(--surface-1)] px-1.5 py-0.5 text-[10.5px] font-medium uppercase tracking-[0.6px] text-[var(--text-3)]" style={MONO}>
                      {s.how === "synced" ? "Synced" : "Live"}
                    </span>
                  </p>
                  <p className="mt-1 text-xs text-[var(--text-3)]">{s.covers}</p>
                  <p className="mt-1 text-xs text-[var(--text-4)]">Read as: {s.readAs}</p>
                </div>
                <div className="min-w-0 text-xs text-[var(--text-2)]">
                  <p>{s.detail}</p>
                  <dl className="mt-1.5 space-y-0.5">
                    {s.stats.map((st) => (
                      <div key={st.label} className="flex gap-1.5">
                        <dt className="text-[var(--text-4)]">{st.label}:</dt>
                        <dd className="tabular-nums" style={MONO}>
                          {st.value}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </div>
                <div className="text-xs text-[var(--text-2)]">
                  <p className="text-[var(--text-4)]">{s.how === "synced" ? "Last synced" : "Last used by Dispatch"}</p>
                  <p className="mt-0.5">{when ? formatRelative(when) : "Not yet"}</p>
                  {s.how === "live" ? (
                    <p className="mt-0.5 text-[var(--text-4)]">
                      {s.usesLast30Days ? `Used in the last 30 days` : "Not used in the last 30 days"}
                    </p>
                  ) : null}
                </div>
                <div className="flex items-center gap-2 md:justify-end">
                  {s.canSwitchOff ? (
                    <Switch checked={s.enabled} disabled={saving !== null} onChange={(on) => void toggle(s.id, on)} label={`${s.label} on for Dispatch`} />
                  ) : (
                    <span className="text-xs text-[var(--text-4)]">Always on</span>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </SettingsCard>

      <SettingsCard number="03" title="Connect more">
        {needsSetup.length ? (
          <ul className="space-y-2">
            {needsSetup.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                <span className="font-medium text-[var(--text-1)]">{s.label}</span>
                <span className="text-[var(--text-3)]">{s.detail}</span>
                <Link href={s.connectAt.href} className="ml-auto inline-flex items-center gap-1 text-xs font-medium text-[var(--brand-700)] hover:underline">
                  {s.connectAt.label}
                  <ArrowTopRightOnSquareIcon className="h-3.5 w-3.5" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-[var(--text-2)]">Every source is connected.</p>
        )}
        <h3 className="mt-6 text-[11px] font-medium uppercase tracking-[0.08em] text-[var(--text-3)]" style={MONO}>
          To be built
        </h3>
        <p className="mt-1 text-xs text-[var(--text-3)]">
          Each of these needs a connection building before Dispatch can read it. Say which matters most and it can be added
          here with its own switch.
        </p>
        <ul className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {PLANNED_SOURCES.map((p) => (
            <li key={p.id} className="flex items-center gap-3 rounded-[8px] border border-[var(--border-2)] px-3 py-2.5">
              <BrandTile icon={PLANNED_ICONS[p.id]} label={p.label} />
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium text-[var(--text-1)]">{p.label}</span>
                <span className="block truncate text-xs text-[var(--text-3)]" title={p.brings}>
                  {p.brings}
                </span>
              </span>
              <span className="shrink-0 rounded-[4px] bg-[var(--surface-1)] px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-[0.06em] text-[var(--text-3)]" style={MONO}>
                To be built
              </span>
            </li>
          ))}
        </ul>
        <div className="mt-3">
          <Button type="button" variant="secondary" size="sm" onClick={() => void q.refetch()} loading={q.isFetching}>
            Check everything again
          </Button>
        </div>
      </SettingsCard>
    </div>
  );
}

/** Each planned source's own mark, from Simple Icons. */
const PLANNED_ICONS: Record<string, SimpleIcon | undefined> = {
  notion: siNotion,
  clickup: siClickup,
  asana: siAsana,
  linear: siLinear,
  trello: siTrello,
  confluence: siConfluence,
  hubspot: siHubspot,
  dropbox: siDropbox,
  airtable: siAirtable,
  miro: siMiro,
  loom: siLoom,
  zoom: siZoom,
  xero: siXero,
  intercom: siIntercom,
};

/** A brand's mark on a neutral tile: its own colour where that reads on both themes, otherwise in the text colour. */
function BrandTile({ icon, label }: { icon: SimpleIcon | undefined; label: string }): ReactNode {
  const fill = icon ? brandFill(icon.hex) : null;
  return (
    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] border border-[var(--border-2)] bg-[var(--surface-1)]" title={label}>
      {icon ? (
        <svg viewBox="0 0 24 24" width={18} height={18} role="img" aria-label={label} className={fill ? undefined : "text-[var(--text-1)]"}>
          <path d={icon.path} fill={fill ?? "currentColor"} />
        </svg>
      ) : (
        <span className="text-xs font-semibold text-[var(--text-2)]">{label.charAt(0)}</span>
      )}
    </span>
  );
}

/**
 * Sources on the left; synced ones run into Foundry, live ones straight to Dispatch; Foundry feeds
 * Dispatch; Dispatch answers in the app and in Slack. Drawn in tokens, so it follows the theme.
 */
function IngestDiagram({ sources }: { sources: SourceStatus[] }) {
  const left = sources.filter((s) => s.id !== "foundry");
  const foundry = sources.find((s) => s.id === "foundry");
  const rowH = 34;
  const top = 16;
  const height = Math.max(top * 2 + left.length * rowH, 260);
  const W = 800;
  const srcX = 8;
  const srcW = 170;
  const foundryBox = { x: 300, y: 24, w: 150, h: 64 };
  const dispatchBox = { x: 470, y: height / 2 - 40, w: 140, h: 80 };
  const outs = [
    { label: "Dispatch panel (app)", y: height / 2 - 52 },
    { label: "Slack: DMs & threads", y: height / 2 + 12 },
  ];
  const mid = (b: { y: number; h: number }) => b.y + b.h / 2;
  return (
    <div className="overflow-x-auto">
      <svg viewBox={`0 0 ${W} ${height}`} className="h-auto w-full min-w-[620px]" role="img" aria-label="How Dispatch's sources connect">
        {left.map((s, i) => {
          const y = top + i * rowH;
          const cy = y + 13;
          const tone = toneOf(s);
          const toFoundry = s.how === "synced";
          const tx = toFoundry ? foundryBox.x : dispatchBox.x;
          const ty = toFoundry ? mid(foundryBox) : mid(dispatchBox);
          const midX = (srcX + srcW + tx) / 2;
          return (
            <g key={s.id}>
              <path
                d={`M ${srcX + srcW} ${cy} C ${midX} ${cy}, ${midX} ${ty}, ${tx} ${ty}`}
                fill="none"
                stroke={TONE_STROKE[tone]}
                strokeWidth={tone === "off" ? 1 : 1.5}
                strokeDasharray={tone === "off" ? "4 4" : undefined}
                opacity={tone === "off" ? 0.6 : 0.85}
              />
              <rect x={srcX} y={y} width={srcW} height={26} rx={6} fill="var(--surface-0)" stroke="var(--border-1)" />
              <circle cx={srcX + 13} cy={cy} r={3.5} fill={TONE_STROKE[tone]} />
              <text x={srcX + 24} y={cy + 4} fontSize={12} fill={tone === "off" ? "var(--text-4)" : "var(--text-1)"}>
                {s.label}
              </text>
              <text x={srcX + srcW - 8} y={cy + 4} fontSize={9.5} textAnchor="end" fill="var(--text-4)" style={MONO}>
                {s.how === "synced" ? "SYNC" : "LIVE"}
              </text>
            </g>
          );
        })}

        {/* Foundry → Dispatch */}
        <path
          d={`M ${foundryBox.x + foundryBox.w} ${mid(foundryBox)} C ${foundryBox.x + foundryBox.w + 20} ${mid(foundryBox)}, ${dispatchBox.x - 20} ${mid(dispatchBox)}, ${dispatchBox.x} ${mid(dispatchBox)}`}
          fill="none"
          stroke="var(--brand-600)"
          strokeWidth={2}
        />
        <rect x={foundryBox.x} y={foundryBox.y} width={foundryBox.w} height={foundryBox.h} rx={10} fill="var(--surface-brand)" stroke="var(--brand-300)" />
        <text x={foundryBox.x + 14} y={foundryBox.y + 26} fontSize={14} fontWeight={600} fill="var(--text-1)">
          Foundry
        </text>
        <text x={foundryBox.x + 14} y={foundryBox.y + 46} fontSize={10.5} fill="var(--text-3)">
          {foundry?.stats[0] ? `${foundry.stats[0].value} clients · ${foundry.stats[1]?.value ?? 0} open tasks` : "Clients, tasks, wiki…"}
        </text>

        <rect x={dispatchBox.x} y={dispatchBox.y} width={dispatchBox.w} height={dispatchBox.h} rx={12} fill="var(--brand-700)" />
        <text x={dispatchBox.x + 16} y={dispatchBox.y + 34} fontSize={15} fontWeight={600} fill="#ffffff">
          Dispatch
        </text>
        <text x={dispatchBox.x + 16} y={dispatchBox.y + 54} fontSize={10.5} fill="#ffffff" opacity={0.8}>
          reads as the asker
        </text>

        {outs.map((o) => (
          <g key={o.label}>
            <path d={`M ${dispatchBox.x + dispatchBox.w} ${mid(dispatchBox)} L ${dispatchBox.x + dispatchBox.w + 22} ${o.y + 20}`} fill="none" stroke="var(--brand-600)" strokeWidth={1.5} />
            <rect x={dispatchBox.x + dispatchBox.w + 22} y={o.y + 6} width={W - (dispatchBox.x + dispatchBox.w + 22) - 6} height={28} rx={6} fill="var(--surface-0)" stroke="var(--border-1)" />
            <text x={dispatchBox.x + dispatchBox.w + 32} y={o.y + 24} fontSize={11.5} fill="var(--text-1)">
              {o.label}
            </text>
          </g>
        ))}
      </svg>
    </div>
  );
}
