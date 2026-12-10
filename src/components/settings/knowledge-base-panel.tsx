"use client";

/**
 * Settings → Knowledge base (Super Admins, §244): Dispatch's second brain on one page. Dan, 9 Dec
 * 2026: "a knowledge base… an ingest diagram, table and structure of how this is all connected
 * and working, and when it was last synced, where its integrations are… add more/less
 * integrations… a data pool".
 *
 * Sources first, as a table: each source's state, what it covers, when Dispatch last used it, and a
 * switch (Foundry itself can't be switched off). A row that isn't ready says where to fix it; a row
 * opens to show how it's read and what's in it. Figma's token is connected here, inside its row,
 * and Figma and GitHub rows can check every client's links. The diagram sits underneath, folded.
 */

import { Fragment, useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronRightIcon } from "@heroicons/react/20/solid";
import { useRouter } from "next/navigation";
import { PLANNED_SOURCES } from "@/lib/dispatch/sources";
import { SettingsCard } from "@/components/settings/settings-card";
import { ConnectionStatus, DISPATCH_SETTINGS_KEY } from "@/components/settings/dispatch-settings-panel";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { LoadingState } from "@/components/ui/motion/loading-state";
import { apiFetch } from "@/lib/api";
import { cn, formatRelative } from "@/lib/format";
import type { KnowledgeStatus, SourceStatus } from "@/server/dispatch/assistant/knowledge";

const KEY = ["dispatch-knowledge"];
const MONO = { fontFamily: "var(--font-mono)" } as const;
const JSON_HEADERS = { "Content-Type": "application/json" };

/** A source's colour on the diagram and its dot in the table. */
function toneOf(s: Pick<SourceStatus, "enabled" | "state">): "on" | "partly" | "off" {
  if (!s.enabled || s.state === "setup") return "off";
  return s.state === "partly" ? "partly" : "on";
}
const TONE_STROKE = { on: "var(--brand-600)", partly: "var(--warning-500)", off: "var(--text-4)" } as const;
const TONE_DOT = { on: "widget-status-dot--success", partly: "widget-status-dot--warning", off: "" } as const;
const TONE_WORD = { on: "Working", partly: "Partly connected", off: "Off or not set up" } as const;

/** Sources whose links (designs, repositories) the link check opens. */
const LINK_SOURCES = new Set(["figma", "github"]);

/**
 * The overview: every source, then how it fits together. The Library of uploads is its own Settings
 * tab since 10 Dec 2026 (/app/settings/library); an old ?tab=library link to this page is sent there.
 */
export function KnowledgeBasePanel() {
  const router = useRouter();
  useEffect(() => {
    if (window.location.pathname.startsWith("/app/") && new URLSearchParams(window.location.search).get("tab") === "library") {
      router.replace("/app/settings/library");
    }
  }, [router]);
  return <KnowledgeOverview />;
}

function KnowledgeOverview() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [saving, setSaving] = useState<string | null>(null);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [linkCheckOpen, setLinkCheckOpen] = useState(false);
  const q = useQuery({ queryKey: KEY, queryFn: () => apiFetch<KnowledgeStatus>("/api/dispatch/knowledge"), staleTime: 60_000 });

  function toggleOpen(id: string, force?: boolean) {
    setOpen((prev) => {
      const next = new Set(prev);
      if (force ?? !next.has(id)) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  async function toggle(id: string, on: boolean) {
    if (!q.data) return;
    const off = q.data.sources.filter((s) => (s.id === id ? !on : !s.enabled) && s.canSwitchOff).map((s) => s.id);
    setSaving(id);
    try {
      await apiFetch("/api/dispatch/settings", { method: "PATCH", headers: JSON_HEADERS, body: JSON.stringify({ disabledSources: off }) });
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
      <SettingsCard title="Sources">
        <p className="text-sm text-[var(--text-3)]">{q.error instanceof Error ? q.error.message : "The knowledge base didn't load."}</p>
      </SettingsCard>
    );
  }
  const { sources, checkedAt } = q.data;
  const planned = PLANNED_SOURCES.map((p) => p.label);

  return (
    <div className="space-y-5">
      <SettingsCard
        title="Sources"
        description="Dispatch reads these when someone asks, as that person, so it only sees what they can."
        right={
          <>
            <span className="text-xs text-[var(--text-4)]">Checked {formatRelative(checkedAt)}</span>
            <Button type="button" variant="secondary" size="sm" onClick={() => void q.refetch()} loading={q.isFetching}>
              Check again
            </Button>
          </>
        }
      >
        <div className="app-table-shell overflow-x-auto">
          <table className="app-table sm:min-w-[640px]">
            <thead>
              <tr>
                <th className="text-left sm:w-[220px]">Source</th>
                <th className="hidden text-left sm:table-cell">Covers</th>
                <th className="hidden w-[130px] text-left sm:table-cell">Last used</th>
                <th className="w-[72px] text-right">On</th>
              </tr>
            </thead>
            <tbody>
              {sources.map((s) => {
                const tone = toneOf(s);
                const expanded = open.has(s.id);
                const used = s.lastUsedAt ? formatRelative(s.lastUsedAt) : "Not yet";
                return (
                  <Fragment key={s.id}>
                    <tr>
                      <td className="align-top">
                        <button
                          type="button"
                          aria-expanded={expanded}
                          aria-controls={`source-${s.id}`}
                          onClick={() => toggleOpen(s.id)}
                          className="flex min-w-0 items-center gap-2 text-left text-sm font-medium text-[var(--text-1)]"
                        >
                          <ChevronRightIcon aria-hidden className={cn("h-4 w-4 shrink-0 text-[var(--text-4)] transition-transform", expanded && "rotate-90")} />
                          <span aria-hidden className={cn("widget-status-dot shrink-0", TONE_DOT[tone])} />
                          <span className="sr-only">{TONE_WORD[tone]}:</span>
                          {s.label}
                          <span className="rounded-[4px] bg-[var(--surface-1)] px-1.5 py-0.5 text-[10.5px] font-medium uppercase tracking-[0.6px] text-[var(--text-3)]" style={MONO}>
                            {s.how === "synced" ? "Synced" : "Live"}
                          </span>
                        </button>
                        <p className="mt-1 pl-6 text-xs text-[var(--text-3)] sm:hidden">{s.covers}</p>
                        <p className="mt-0.5 pl-6 text-xs text-[var(--text-4)] sm:hidden">Last used: {used}</p>
                        <RowAction source={s} onOpen={() => toggleOpen(s.id, true)} onCheckLinks={() => setLinkCheckOpen(true)} />
                      </td>
                      <td className="hidden align-top text-xs text-[var(--text-3)] sm:table-cell">
                        <span className="line-clamp-2" title={s.covers}>
                          {s.covers}
                        </span>
                      </td>
                      <td className="hidden align-top text-xs text-[var(--text-2)] sm:table-cell">{used}</td>
                      <td className="align-top text-right">
                        {s.canSwitchOff ? (
                          <Switch checked={s.enabled} disabled={saving !== null} onChange={(on) => void toggle(s.id, on)} label={`${s.label} on for Dispatch`} />
                        ) : (
                          <span className="whitespace-nowrap text-xs text-[var(--text-4)]">Always on</span>
                        )}
                      </td>
                    </tr>
                    {expanded ? (
                      <tr id={`source-${s.id}`}>
                        <td colSpan={4} className="bg-[var(--surface-1)]">
                          <SourceDetails source={s} />
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-xs text-[var(--text-4)]">
          Planned: {planned.slice(0, 6).join(", ")} and {planned.length - 6} more. Ask if you need one.
        </p>
      </SettingsCard>

      <details className="group">
        <summary className="flex cursor-pointer list-none items-center [&::-webkit-details-marker]:hidden gap-1.5 text-sm font-medium text-[var(--text-1)]">
          <ChevronRightIcon aria-hidden className="h-4 w-4 text-[var(--text-4)] transition-transform group-open:rotate-90" />
          How it fits together
        </summary>
        <div className="mt-3">
          <p className="mb-3 text-xs text-[var(--text-3)]">
            Meeting notes and uploaded files come into Foundry first; everything else is read live when someone asks.
          </p>
          <IngestDiagram sources={sources} />
          <div className="mt-3 flex flex-wrap gap-4 text-xs text-[var(--text-3)]">
            {(["on", "partly", "off"] as const).map((t) => (
              <span key={t} className="inline-flex items-center gap-1.5">
                <span aria-hidden className={cn("widget-status-dot", TONE_DOT[t])} />
                {TONE_WORD[t]}
              </span>
            ))}
          </div>
        </div>
      </details>

      <LinkCheckDialog open={linkCheckOpen} onClose={() => setLinkCheckOpen(false)} />
    </div>
  );
}

/**
 * The one thing to do on a row, under its name: connect Figma here, check Figma's and GitHub's
 * links, or go to where a source that isn't ready is set up.
 */
function RowAction({ source: s, onOpen, onCheckLinks }: { source: SourceStatus; onOpen: () => void; onCheckLinks: () => void }) {
  const cls = "text-xs font-medium text-[var(--brand-700)] hover:underline";
  const items: ReactNode[] = [];
  if (s.id === "figma" && s.state === "setup") {
    items.push(
      <button key="connect" type="button" className={cls} onClick={onOpen}>
        Add a Figma token
      </button>,
    );
  } else if (s.state !== "ready" && s.id !== "figma") {
    items.push(
      <Link key="fix" href={s.connectAt.href} className={cls} title={s.detail}>
        {s.connectAt.label}
      </Link>,
    );
  }
  if (LINK_SOURCES.has(s.id) && s.state !== "setup") {
    items.push(
      <button key="links" type="button" className={cls} onClick={onCheckLinks}>
        Check links
      </button>,
    );
  }
  if (!items.length) return null;
  return <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 pl-6">{items}</div>;
}

/** A row, opened: the connection in a line, who it's read as, what's in it, and Figma's token. */
function SourceDetails({ source: s }: { source: SourceStatus }) {
  return (
    <div className="space-y-3 text-xs">
      {s.id === "figma" ? <FigmaToken connected={s.state !== "setup"} /> : null}
      <p className="text-sm text-[var(--text-2)]">{s.detail}</p>
      <dl className="grid gap-x-6 gap-y-1.5 sm:grid-cols-2">
        <div className="min-w-0">
          <dt className="text-[var(--text-4)]">Read as</dt>
          <dd className="text-[var(--text-2)]">{s.readAs}</dd>
        </div>
        {s.how === "synced" ? (
          <div>
            <dt className="text-[var(--text-4)]">Last synced</dt>
            <dd className="text-[var(--text-2)]">{s.lastSyncedAt ? formatRelative(s.lastSyncedAt) : "Not yet"}</dd>
          </div>
        ) : null}
        <div>
          <dt className="text-[var(--text-4)]">Used by Dispatch, last 30 days</dt>
          <dd className="tabular-nums text-[var(--text-2)]" style={MONO}>
            {s.usesLast30Days ? `${s.usesLast30Days.toLocaleString("en-GB")}×` : "Not used"}
          </dd>
        </div>
        {s.stats.map((st) => (
          <div key={st.label}>
            <dt className="text-[var(--text-4)]">{st.label}</dt>
            <dd className="tabular-nums text-[var(--text-2)]" style={MONO}>
              {st.value}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/**
 * The workspace's Figma token: the field and its Save while there's none; once saved, only
 * Disconnect, which asks first because the token can't be shown again.
 */
function FigmaToken({ connected }: { connected: boolean }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [token, setToken] = useState("");
  const [pending, setPending] = useState<"save" | "off" | null>(null);
  const [confirm, setConfirm] = useState(false);

  async function save(figmaToken: string | null) {
    setPending(figmaToken ? "save" : "off");
    try {
      await apiFetch("/api/dispatch/settings", { method: "PATCH", headers: JSON_HEADERS, body: JSON.stringify({ figmaToken }) });
      await Promise.all([queryClient.invalidateQueries({ queryKey: KEY }), queryClient.invalidateQueries({ queryKey: DISPATCH_SETTINGS_KEY })]);
      toast.success(figmaToken ? "Figma connected" : "Figma disconnected");
      if (figmaToken) setToken("");
      else setConfirm(false);
    } catch (err) {
      toast.error("Not saved", err instanceof Error ? err.message : undefined);
    } finally {
      setPending(null);
    }
  }

  return (
    <div className="border-b border-[var(--border-2)] pb-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p className="text-sm font-medium text-[var(--text-1)]">Figma token</p>
        <div className="flex items-center gap-3">
          <ConnectionStatus connected={connected} />
          {connected ? (
            <Button type="button" variant="secondary" size="sm" onClick={() => setConfirm(true)}>
              Disconnect
            </Button>
          ) : null}
        </div>
      </div>
      {connected ? null : (
        <>
          <p className="mt-1 text-xs text-[var(--text-3)]">Lets Dispatch read the designs linked on each client in Portal.</p>
          <form
            className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-end"
            onSubmit={(e) => {
              e.preventDefault();
              if (token.trim()) void save(token.trim());
            }}
          >
            <label className="block min-w-0 flex-1">
              <span className="app-field-label">Personal access token</span>
              <input className="app-input" type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} placeholder="figd_…" />
            </label>
            <Button type="submit" variant="secondary" size="sm" loading={pending === "save"} disabled={!token.trim()}>
              Save token
            </Button>
          </form>
          <details className="mt-2 text-xs text-[var(--text-3)]">
            <summary className="cursor-pointer font-medium text-[var(--brand-700)]">How to get one</summary>
            <ol className="mt-1.5 list-decimal space-y-1 pl-5">
              <li>Sign in to Figma with an account that can see the clients&apos; files.</li>
              <li>Open Settings → Security → Personal access tokens, and make one with &quot;File content&quot; read-only.</li>
              <li>Paste it here. It&apos;s checked against one of those files, stored encrypted and never shown again.</li>
            </ol>
          </details>
        </>
      )}
      <Modal open={confirm} onClose={() => setConfirm(false)} title="Disconnect Figma?">
        <p className="text-sm text-[var(--text-2)]">
          Dispatch stops reading designs straight away. The token can&apos;t be shown again, so you&apos;ll need it, or a new one, to
          connect again.
        </p>
        <div className="mt-5 flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={() => setConfirm(false)}>
            Keep
          </Button>
          <Button type="button" variant="danger" loading={pending === "off"} onClick={() => void save(null)}>
            Disconnect
          </Button>
        </div>
      </Modal>
    </div>
  );
}

interface LinkCheckResult {
  checkedAt: string;
  clients: {
    clientId: string;
    clientName: string;
    clientSlug: string;
    links: { kind: "design" | "repo"; name: string; url: string | null; ok: boolean; problem: string | null; fix: string | null }[];
    gaps: string[];
  }[];
}

/**
 * Which designs and repositories Dispatch can open, client by client, and how to fix the ones it
 * can't (§173). Runs when opened: it opens every active client's links, which takes a moment.
 */
function LinkCheckDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const q = useQuery({
    queryKey: ["dispatch-links"],
    queryFn: () => apiFetch<LinkCheckResult>("/api/dispatch/links"),
    enabled: open,
    staleTime: 0,
    retry: false,
  });
  const result = q.data ?? null;
  const running = q.isFetching;
  const error = q.error ? (q.error instanceof Error ? q.error.message : "The check didn't finish.") : null;
  const run = () => void q.refetch();
  const broken = result ? result.clients.reduce((n, c) => n + c.links.filter((l) => !l.ok).length, 0) : 0;
  return (
    <Modal open={open} onClose={onClose} title="What Dispatch can open" panelClassName="max-w-[640px]">
      <p className="text-sm text-[var(--text-3)]">Every active client&apos;s Figma designs and GitHub repositories, opened the way Dispatch does.</p>
      {error ? <p className="mt-3 text-sm text-[var(--warning-500)]">{error}</p> : null}
      {running && !result ? <LoadingState label="Opening every link…" variant="block" /> : null}
      {result ? (
        <div className="mt-4 space-y-3">
          <p className="text-xs text-[var(--text-3)]">
            {broken ? `${broken} link${broken === 1 ? "" : "s"} won't open.` : "Everything linked opens."} Checked{" "}
            {new Date(result.checkedAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}.
          </p>
          <ul className="max-h-[min(50vh,420px)] divide-y divide-[var(--border-2)] overflow-y-auto rounded-[10px] border border-[var(--border-2)]">
            {result.clients.map((c) => {
              const bad = c.links.filter((l) => !l.ok);
              return (
                <li key={c.clientId} className="px-3 py-2.5">
                  <div className="flex items-center gap-2">
                    <Link href={`/app/portal/${c.clientSlug}`} className="text-sm font-medium text-[var(--text-1)] hover:text-[var(--brand-700)]">
                      {c.clientName}
                    </Link>
                    <span className={bad.length ? "ml-auto text-xs text-[var(--warning-500)]" : "ml-auto text-xs text-[var(--text-4)]"}>
                      {c.links.length ? `${c.links.length - bad.length} of ${c.links.length} open` : "nothing linked"}
                    </span>
                  </div>
                  {bad.map((l) => (
                    <div key={`${l.kind}:${l.name}`} className="mt-1.5 text-xs text-[var(--text-2)]">
                      <span className="font-medium">
                        {l.kind === "design" ? "Design" : "Code"}: {l.name}.
                      </span>{" "}
                      {l.problem} <span className="text-[var(--text-3)]">{l.fix}</span>
                    </div>
                  ))}
                  {c.gaps.map((g) => (
                    <p key={g} className="mt-1 text-xs text-[var(--text-4)]">
                      {g}
                    </p>
                  ))}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
      <div className="mt-5 flex justify-end gap-2">
        <Button type="button" variant="secondary" loading={running} onClick={run}>
          Check again
        </Button>
        <Button type="button" variant="primary" onClick={onClose}>
          Done
        </Button>
      </div>
    </Modal>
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
