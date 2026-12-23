"use client";

/**
 * Dispatch → Knowledge base (Super Admins, §244): Dispatch's second brain on one page. Dan, 9 Dec
 * 2026: "a knowledge base… an ingest diagram, table and structure of how this is all connected
 * and working, and when it was last synced, where its integrations are… add more/less
 * integrations… a data pool".
 *
 * Redesigned 10 Dec 2026 (§288), Dan: "marginally smaller, open all the time, and at the top it is
 * a nice visual, maybe a small animation to show the ingest… then all the toggles for sources,
 * could be better designs and live underneath".
 *
 *  - How it fits together, first and always open: the diagram, drawn at its own size so it never
 *    scales up past the page, with packets running along every connection that's working.
 *  - Sources underneath, one card each: what it is, whether it's working, when Dispatch last used
 *    it, and its switch (Foundry itself can't be switched off). A card that isn't ready carries its
 *    fix; Details opens what's in it, Figma's token and the link check.
 */

import { useEffect, useState, type ComponentType, type ReactNode, type SVGProps } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import {
  BookOpenIcon,
  CalendarDaysIcon,
  ChatBubbleLeftRightIcon,
  CodeBracketIcon,
  CubeIcon,
  DocumentArrowUpIcon,
  EnvelopeIcon,
  FolderIcon,
  GlobeAltIcon,
  HashtagIcon,
  LightBulbIcon,
  SwatchIcon,
} from "@heroicons/react/24/outline";
import { PLANNED_SOURCES } from "@/lib/dispatch/sources";
import { SettingsCard } from "@/components/settings/settings-card";
import { ConnectionStatus, DISPATCH_SETTINGS_KEY } from "@/components/settings/dispatch-settings-panel";
import { dispatchHref } from "@/lib/dispatch/page";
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

type Tone = "on" | "partly" | "off";

/** A source's colour on the diagram and its dot on its card. */
function toneOf(s: Pick<SourceStatus, "enabled" | "state">): Tone {
  if (!s.enabled || s.state === "setup") return "off";
  return s.state === "partly" ? "partly" : "on";
}
/** Lines are brand blue when data flows; the dots say working in green, like every status dot. */
const TONE_STROKE = { on: "var(--brand-600)", partly: "var(--warning-500)", off: "var(--text-4)" } as const;
const TONE_DOT = { on: "widget-status-dot--success", partly: "widget-status-dot--warning", off: "" } as const;
const TONE_WORD = { on: "Working", partly: "Partly connected", off: "Off or not set up" } as const;

/** What a card says about itself: switched off and not set up are different things to fix. */
function stateWord(s: SourceStatus): string {
  if (!s.enabled) return "Off";
  if (s.state === "setup") return "Not set up";
  return s.state === "partly" ? "Partly connected" : "Working";
}

/** Sources whose links (designs, repositories) the link check opens. */
const LINK_SOURCES = new Set(["figma", "github"]);

const SOURCE_ICON: Record<string, ComponentType<SVGProps<SVGSVGElement>>> = {
  foundry: CubeIcon,
  library: DocumentArrowUpIcon,
  meetings: ChatBubbleLeftRightIcon,
  drive: FolderIcon,
  gmail: EnvelopeIcon,
  slack: HashtagIcon,
  calendar: CalendarDaysIcon,
  github: CodeBracketIcon,
  figma: SwatchIcon,
  web: GlobeAltIcon,
  memory: LightBulbIcon,
};

/**
 * The overview: how it fits together, then every source. The Library of uploads is its own tab since
 * 10 Dec 2026, on Dispatch's page since §371 (/app/dispatch/library); an old ?tab=library link to
 * this page is sent there.
 */
export function KnowledgeBasePanel() {
  const router = useRouter();
  useEffect(() => {
    if (window.location.pathname.startsWith("/app/") && new URLSearchParams(window.location.search).get("tab") === "library") {
      router.replace(dispatchHref("library"));
    }
  }, [router]);
  return <KnowledgeOverview />;
}

function KnowledgeOverview() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [saving, setSaving] = useState<string | null>(null);
  const [detailsId, setDetailsId] = useState<string | null>(null);
  const [linkCheckOpen, setLinkCheckOpen] = useState(false);
  const q = useQuery({ queryKey: KEY, queryFn: () => apiFetch<KnowledgeStatus>("/api/dispatch/knowledge"), staleTime: 60_000 });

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
  const tally = { on: 0, partly: 0, off: 0 };
  for (const s of sources) tally[toneOf(s)] += 1;
  const lookups = sources.reduce((n, s) => n + s.usesLast30Days, 0);
  const details = detailsId ? (sources.find((s) => s.id === detailsId) ?? null) : null;

  return (
    <div className="space-y-6">
      <SettingsCard
        title="How it fits together"
        description="Meeting notes and uploaded files come into Foundry first. Everything else is read live, as the person asking."
        right={
          <>
            <span className="text-xs text-[var(--text-4)]">Checked {formatRelative(checkedAt)}</span>
            <Button type="button" variant="secondary" size="sm" onClick={() => void q.refetch()} loading={q.isFetching}>
              Check again
            </Button>
          </>
        }
      >
        <IngestDiagram sources={sources} />
        <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-[var(--text-3)]">
          {(["on", "partly", "off"] as const).map((t) => (
            <span key={t} className="inline-flex items-center gap-2">
              <svg aria-hidden width="18" height="6" viewBox="0 0 18 6">
                <line x1="1" y1="3" x2="17" y2="3" stroke={TONE_STROKE[t]} strokeWidth={t === "off" ? 1.25 : 2} strokeDasharray={t === "off" ? "3 3" : undefined} strokeLinecap="round" />
              </svg>
              {TONE_WORD[t]}
              <span className="tabular-nums text-[var(--text-4)]" style={MONO}>
                {tally[t]}
              </span>
            </span>
          ))}
          <span className="tabular-nums text-[var(--text-4)] sm:ml-auto" style={MONO}>
            {lookups.toLocaleString("en-GB")} lookups in 30 days
          </span>
        </div>
      </SettingsCard>

      <SettingsCard
        title="Sources"
        description="Dispatch reads these when someone asks, as that person, so it only sees what they can. Switch one off and it stops for everyone."
        right={
          <span className="text-xs tabular-nums text-[var(--text-4)]" style={MONO}>
            {sources.filter((s) => s.enabled).length} OF {sources.length} ON
          </span>
        }
      >
        <ul className="grid gap-3 lg:grid-cols-2">
          {sources.map((s) => (
            <SourceCard
              key={s.id}
              source={s}
              saving={saving}
              onToggle={(on) => void toggle(s.id, on)}
              onDetails={() => setDetailsId(s.id)}
              onCheckLinks={() => setLinkCheckOpen(true)}
            />
          ))}
        </ul>
        <p className="mt-3 text-xs text-[var(--text-4)]">
          Planned: {planned.slice(0, 6).join(", ")} and {planned.length - 6} more. Ask if you need one.
        </p>
      </SettingsCard>

      <Modal open={!!details} onClose={() => setDetailsId(null)} title={details?.label ?? ""} panelClassName="w-full max-w-[560px]">
        {details ? (
          <div className="p-5">
            <SourceDetails source={details} />
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              {LINK_SOURCES.has(details.id) && details.state !== "setup" ? (
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => {
                    setDetailsId(null);
                    setLinkCheckOpen(true);
                  }}
                >
                  Check links
                </Button>
              ) : null}
              <Button type="button" variant="primary" onClick={() => setDetailsId(null)}>
                Done
              </Button>
            </div>
          </div>
        ) : null}
      </Modal>
      <LinkCheckDialog open={linkCheckOpen} onClose={() => setLinkCheckOpen(false)} />
    </div>
  );
}

/**
 * One source: an icon, its name and whether it's read live or synced, what it covers, the switch;
 * underneath, whether it's working and when Dispatch last used it, its fix if it needs one, and
 * Details.
 */
function SourceCard({
  source: s,
  saving,
  onToggle,
  onDetails,
  onCheckLinks,
}: {
  source: SourceStatus;
  saving: string | null;
  onToggle: (on: boolean) => void;
  onDetails: () => void;
  onCheckLinks: () => void;
}) {
  const tone = toneOf(s);
  const Icon = SOURCE_ICON[s.id] ?? BookOpenIcon;
  const used = s.lastUsedAt ? `Used ${formatRelative(s.lastUsedAt)}` : "Not used yet";
  return (
    <li
      data-source={s.id}
      className={cn(
        "flex min-w-0 flex-col rounded-[10px] border bg-[var(--surface-0)] p-3.5 transition-colors",
        s.enabled ? "border-[var(--border-2)] hover:border-[var(--border-1)]" : "border-dashed border-[var(--border-2)]",
      )}
    >
      <div className="flex items-start gap-3">
        <span
          aria-hidden
          className={cn(
            "inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] border",
            tone === "off"
              ? "border-[var(--border-2)] bg-[var(--surface-1)] text-[var(--text-4)]"
              : "border-[var(--brand-100)] bg-[var(--surface-brand-soft)] text-[var(--brand-700)]",
          )}
        >
          <Icon className="h-[18px] w-[18px]" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-2">
            <h3 className={cn("truncate text-sm font-semibold", s.enabled ? "text-[var(--text-1)]" : "text-[var(--text-3)]")} title={s.label}>
              {s.label}
            </h3>
            <span className="shrink-0 rounded-[4px] bg-[var(--surface-1)] px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-[0.6px] text-[var(--text-3)]" style={MONO}>
              {s.how === "synced" ? "Synced" : "Live"}
            </span>
          </div>
          <p className="mt-0.5 line-clamp-2 text-xs leading-[1.45] text-[var(--text-3)]" title={s.covers}>
            {s.covers}
          </p>
        </div>
        <div className="shrink-0 pt-0.5">
          {s.canSwitchOff ? (
            <Switch checked={s.enabled} disabled={saving !== null} onChange={onToggle} label={`${s.label} on for Dispatch`} />
          ) : (
            <span className="whitespace-nowrap text-[10px] uppercase tracking-[0.6px] text-[var(--text-4)]" style={MONO}>
              Always on
            </span>
          )}
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-[var(--border-2)] pt-2.5 text-xs">
        <span className="inline-flex items-center gap-1.5 text-[var(--text-2)]">
          <span aria-hidden className={cn("widget-status-dot", TONE_DOT[tone])} />
          {stateWord(s)}
        </span>
        <span className="text-[var(--text-4)]">{used}</span>
        <span className="ml-auto flex flex-wrap items-center gap-x-3 gap-y-1">
          <CardActions source={s} onDetails={onDetails} onCheckLinks={onCheckLinks} />
          <button type="button" onClick={onDetails} className="font-medium text-[var(--text-3)] hover:text-[var(--text-1)]" aria-label={`${s.label}: details`}>
            Details
          </button>
        </span>
      </div>
    </li>
  );
}

/**
 * The one thing to do on a card besides Details: connect Figma, check Figma's and GitHub's links,
 * or go to where a source that isn't ready is set up.
 */
function CardActions({ source: s, onDetails, onCheckLinks }: { source: SourceStatus; onDetails: () => void; onCheckLinks: () => void }) {
  const cls = "font-medium text-[var(--brand-700)] hover:underline";
  const items: ReactNode[] = [];
  if (s.id === "figma" && s.state === "setup") {
    items.push(
      <button key="connect" type="button" className={cls} onClick={onDetails}>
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
  return <>{items}</>;
}

/** A source, opened: the connection in a line, who it's read as, what's in it, and Figma's token. */
function SourceDetails({ source: s }: { source: SourceStatus }) {
  // Two facts to a row: when the half-width ones come out odd, the last one takes the whole row,
  // so the grid never ends on an empty grey cell.
  const halves = 2 + (s.how === "synced" ? 1 : 0) + s.stats.length;
  const lastWide = halves % 2 === 1;
  return (
    <div className="space-y-4 text-xs">
      <p className="text-sm text-[var(--text-2)]">{s.detail}</p>
      {s.id === "figma" ? <FigmaToken connected={s.state !== "setup"} /> : null}
      <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-[10px] border border-[var(--border-2)] bg-[var(--border-2)]">
        <Fact label="Read as" wide>
          {s.readAs}
        </Fact>
        <Fact label="How">{s.how === "synced" ? "Synced into Foundry" : "Read live when asked"}</Fact>
        {s.how === "synced" ? <Fact label="Last synced">{s.lastSyncedAt ? formatRelative(s.lastSyncedAt) : "Not yet"}</Fact> : null}
        <Fact label="Used, last 30 days" mono wide={lastWide && s.stats.length === 0}>
          {s.usesLast30Days ? `${s.usesLast30Days.toLocaleString("en-GB")}×` : "Not used"}
        </Fact>
        {s.stats.map((st, i) => (
          <Fact key={st.label} label={st.label} mono wide={lastWide && i === s.stats.length - 1}>
            {st.value}
          </Fact>
        ))}
      </dl>
      {s.state !== "ready" && s.id !== "figma" ? (
        <p className="text-[var(--text-3)]">
          Set up in{" "}
          <Link href={s.connectAt.href} className="font-medium text-[var(--brand-700)] hover:underline">
            {s.connectAt.label}
          </Link>
          .
        </p>
      ) : null}
    </div>
  );
}

function Fact({ label, children, mono, wide }: { label: string; children: ReactNode; mono?: boolean; wide?: boolean }) {
  return (
    <div className={cn("min-w-0 bg-[var(--surface-0)] px-3 py-2.5", wide && "col-span-2")}>
      <dt className="text-[10px] uppercase tracking-[0.6px] text-[var(--text-4)]" style={MONO}>
        {label}
      </dt>
      <dd className={cn("mt-0.5 text-[13px] text-[var(--text-1)]", mono && "tabular-nums")} style={mono ? MONO : undefined}>
        {children}
      </dd>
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
    <div className="rounded-[10px] border border-[var(--border-2)] bg-[var(--surface-1)] p-3.5">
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
        <div className="p-5">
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
    <Modal open={open} onClose={onClose} title="What Dispatch can open" panelClassName="w-full max-w-[640px]">
      <div className="p-5">
      <p className="text-sm text-[var(--text-3)]">Every active client&apos;s Figma designs and GitHub repositories, opened the way Dispatch does.</p>
      {error ? <p className="mt-3 text-sm text-[var(--warning-text)]">{error}</p> : null}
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
                    <span className={bad.length ? "ml-auto text-xs text-[var(--warning-text)]" : "ml-auto text-xs text-[var(--text-4)]"}>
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
      </div>
    </Modal>
  );
}

/**
 * Sources on the left; synced ones run into Foundry, live ones straight to Dispatch; Foundry feeds
 * Dispatch; Dispatch answers in the app and in Slack. Drawn in tokens, so it follows the theme.
 *
 * Drawn at its own width (`maxWidth: W`) and never scaled up: stretched to a wide page, 11px labels
 * became 18px and the diagram took a whole screen (Dan, 10 Dec 2026). Below ~600px it scrolls
 * sideways in its frame rather than shrinking the type to nothing.
 *
 * Every working connection carries a packet (`.motion-flow-packet`, globals.css) travelling toward
 * Dispatch, staggered so they don't move as one; off connections are dashed and still. Packets are
 * hidden for anyone who prefers reduced motion.
 */
function IngestDiagram({ sources }: { sources: SourceStatus[] }) {
  const left = sources.filter((s) => s.id !== "foundry");
  const foundry = sources.find((s) => s.id === "foundry");
  const W = 760;
  const rowH = 30;
  const pillH = 24;
  const top = 14;
  const height = Math.max(top * 2 + left.length * rowH - (rowH - pillH), 230);
  const srcX = 8;
  const srcW = 168;
  const foundryBox = { x: 286, y: top, w: 156, h: 54 };
  const dispatchBox = { x: 470, y: height / 2 - 34, w: 132, h: 68 };
  const outX = 634;
  const outW = W - outX - 6;
  const outs = [
    { label: "Dispatch panel", y: height / 2 - 34 },
    { label: "Slack DMs, threads", y: height / 2 + 8 },
  ];
  const dCy = dispatchBox.y + dispatchBox.h / 2;
  const fCy = foundryBox.y + foundryBox.h / 2;
  const foundryToDispatch = `M ${foundryBox.x + foundryBox.w} ${fCy} C ${foundryBox.x + foundryBox.w + 40} ${fCy}, ${dispatchBox.x + dispatchBox.w / 2} ${foundryBox.y + foundryBox.h + 10}, ${dispatchBox.x + dispatchBox.w / 2} ${dispatchBox.y}`;
  let lane = 0;
  const packet = (d: string, tone: Tone, key: string) =>
    tone === "off" ? null : (
      <path
        key={key}
        d={d}
        pathLength={100}
        fill="none"
        stroke={TONE_STROKE[tone]}
        strokeWidth={3.5}
        strokeLinecap="round"
        strokeDasharray="2 98"
        className="motion-flow-packet"
        style={{ animationDelay: `${-(lane++ * 0.37) % 2.8}s` }}
      />
    );

  return (
    <div
      className="overflow-x-auto rounded-[10px] border border-[var(--border-2)] bg-[var(--surface-0)] p-3 sm:p-4"
      style={{ backgroundImage: "radial-gradient(var(--border-2) 1px, transparent 1px)", backgroundSize: "16px 16px" }}
    >
      <svg viewBox={`0 0 ${W} ${height}`} width="100%" style={{ maxWidth: W }} className="mx-auto block h-auto min-w-[600px]" role="img" aria-label="How Dispatch's sources connect">
        {left.map((s, i) => {
          const y = top + i * rowH;
          const cy = y + pillH / 2;
          const tone = toneOf(s);
          const toFoundry = s.how === "synced";
          const tx = toFoundry ? foundryBox.x : dispatchBox.x;
          const ty = toFoundry ? fCy : dCy;
          const midX = (srcX + srcW + tx) / 2;
          const d = `M ${srcX + srcW} ${cy} C ${midX} ${cy}, ${midX} ${ty}, ${tx} ${ty}`;
          return (
            <g key={s.id} data-source={s.id}>
              <path
                d={d}
                fill="none"
                stroke={TONE_STROKE[tone]}
                strokeWidth={tone === "off" ? 1 : 1.25}
                strokeDasharray={tone === "off" ? "3 4" : undefined}
                opacity={tone === "off" ? 0.55 : 0.45}
              />
              {packet(d, tone, `${s.id}-packet`)}
              <rect x={srcX} y={y} width={srcW} height={pillH} rx={6} fill="var(--surface-0)" stroke="var(--border-1)" />
              <circle
                cx={srcX + 12}
                cy={cy}
                r={3}
                fill={tone === "on" ? "var(--success-500)" : tone === "partly" ? "var(--warning-500)" : "var(--text-4)"}
              />
              <text x={srcX + 22} y={cy + 3.8} fontSize={11.5} fill={tone === "off" ? "var(--text-4)" : "var(--text-1)"}>
                {s.label}
              </text>
              <text x={srcX + srcW - 8} y={cy + 3.3} fontSize={8.5} letterSpacing={0.6} textAnchor="end" fill="var(--text-4)" style={MONO}>
                {s.how === "synced" ? "SYNC" : "LIVE"}
              </text>
            </g>
          );
        })}

        {/* Foundry → Dispatch */}
        <path d={foundryToDispatch} fill="none" stroke="var(--brand-600)" strokeWidth={1.5} opacity={0.5} />
        {packet(foundryToDispatch, "on", "foundry-packet")}
        <rect x={foundryBox.x} y={foundryBox.y} width={foundryBox.w} height={foundryBox.h} rx={10} fill="var(--surface-brand-soft)" stroke="var(--brand-300)" />
        <text x={foundryBox.x + 14} y={foundryBox.y + 23} fontSize={13} fontWeight={600} fill="var(--text-1)">
          Foundry
        </text>
        <text x={foundryBox.x + 14} y={foundryBox.y + 40} fontSize={10} fill="var(--text-3)">
          {foundry?.stats[0] ? `${foundry.stats[0].value} clients · ${foundry.stats[1]?.value ?? 0} open tasks` : "Clients, tasks, wiki…"}
        </text>

        {/* Dispatch → where it answers */}
        {outs.map((o) => {
          const d = `M ${dispatchBox.x + dispatchBox.w} ${dCy} C ${outX - 12} ${dCy}, ${outX - 18} ${o.y + 13}, ${outX} ${o.y + 13}`;
          return (
            <g key={o.label}>
              <path d={d} fill="none" stroke="var(--brand-600)" strokeWidth={1.25} opacity={0.5} />
              {packet(d, "on", `${o.label}-packet`)}
              <rect x={outX} y={o.y} width={outW} height={26} rx={6} fill="var(--surface-0)" stroke="var(--border-1)" />
              <text x={outX + 10} y={o.y + 17} fontSize={11} fill="var(--text-1)">
                {o.label}
              </text>
            </g>
          );
        })}

        <rect x={dispatchBox.x} y={dispatchBox.y} width={dispatchBox.w} height={dispatchBox.h} rx={12} fill="var(--brand-700)" />
        <text x={dispatchBox.x + 16} y={dispatchBox.y + 30} fontSize={14} fontWeight={600} fill="#ffffff">
          Dispatch
        </text>
        <text x={dispatchBox.x + 16} y={dispatchBox.y + 48} fontSize={10} fill="#ffffff" opacity={0.8}>
          reads as the asker
        </text>
      </svg>
    </div>
  );
}
