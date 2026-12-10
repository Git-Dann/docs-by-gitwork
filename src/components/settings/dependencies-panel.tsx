"use client";

/**
 * Settings → Developer → Dependencies (§248, Admins and Super Admins): what Foundry runs on and
 * what's out of date, live, so nobody has to run an audit by hand to find out.
 *
 *  01 Summary: advisories, how far behind, and any support window closing.
 *  02 Runtime & infrastructure: Node, Next.js, Postgres, pgvector and the images, with the date
 *     each line stops getting security fixes.
 *  03 Security: advisories against installed versions, including the ones that come in through
 *     another package, and whether they reach production.
 *  04 Packages: every direct dependency, security first, then by how far behind it is.
 *
 * Installed versions are what the running image was built with, not what this checkout says.
 */

import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowPathIcon, ArrowTopRightOnSquareIcon } from "@heroicons/react/24/outline";
import { SettingsCard } from "@/components/settings/settings-card";
import { Segmented } from "@/components/ui/segmented";
import { SortHeader } from "@/components/ui/sort-header";
import { LoadingState } from "@/components/ui/motion/loading-state";
import { useToast } from "@/components/ui/toast";
import { useStoredSort } from "@/hooks/use-stored-sort";
import { apiFetch } from "@/lib/api";
import { cn, formatRelative } from "@/lib/format";
import { sortRows, type SortValue } from "@/lib/table-sort";
import type {
  AdvisoryRow,
  DependencyReport,
  EolInfo,
  PackageGroup,
  PackageRow,
  RuntimeItem,
  Severity,
} from "@/server/system/types";

const KEY = ["settings-dependencies"];
const ENDPOINT = "/api/settings/dependencies";
const MONO = { fontFamily: "var(--font-mono)" } as const;

// DESIGN.md's badge recipe. Neutral uses tokens: slate-* has no dark remap.
const BADGE = "inline-flex shrink-0 items-center rounded-[4px] border px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide";
const TONE = {
  red: "border-red-200 bg-red-50 text-red-700",
  amber: "border-amber-200 bg-amber-50 text-amber-700",
  blue: "border-blue-200 bg-blue-50 text-blue-700",
  green: "border-emerald-200 bg-emerald-50 text-emerald-700",
  neutral: "border-[var(--border-1)] bg-[var(--surface-1)] text-[var(--text-3)]",
} as const;
type Tone = keyof typeof TONE;

function Badge({ tone, children, title }: { tone: Tone; children: React.ReactNode; title?: string }) {
  return (
    <span className={cn(BADGE, TONE[tone])} title={title}>
      {children}
    </span>
  );
}

const SEVERITY_TONE: Record<Severity, Tone> = { critical: "red", high: "red", moderate: "amber", low: "neutral" };
const SEVERITY_RANK: Record<Severity, number> = { critical: 0, high: 1, moderate: 2, low: 3 };

const GROUP_LABEL: Record<PackageGroup, string> = {
  security: "Security",
  major: "Major behind",
  "minor-patch": "Minor or patch behind",
  current: "Up to date",
  unknown: "Couldn't check",
  local: "Vendored",
};
/** The "Behind" chip says how far, whatever group the row sits in (security is said by its own chip). */
function bumpTone(p: PackageRow): Tone {
  if (p.bump === "major") return "amber";
  if (p.bump === "minor" || p.bump === "patch" || p.bump === "prerelease") return "blue";
  if (p.bump === "current" || p.bump === "ahead") return "green";
  return "neutral";
}
/** "Behind" sorts most-behind first. */
const BUMP_RANK: Record<PackageRow["bump"], number> = { major: 0, minor: 1, patch: 2, prerelease: 3, ahead: 4, current: 5, unknown: 6 };

function bumpWord(p: PackageRow): string {
  switch (p.bump) {
    case "major":
      return "Major";
    case "minor":
      return "Minor";
    case "patch":
      return "Patch";
    case "prerelease":
      return "Pre-release";
    case "current":
      return "Current";
    case "ahead":
      return "Ahead";
    default:
      return p.group === "local" ? "Vendored" : "Unknown";
  }
}

function formatDay(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

/** "Security support ends 31 Jan 2027 · 53 days" and its tone. */
function eolLine(e: EolInfo): { tone: Tone; chip: string; text: string } | null {
  if (e.error && !e.cycle) return { tone: "neutral", chip: "Couldn't check", text: e.error };
  if (!e.cycle) return null;
  const ends = e.endsOn ? formatDay(e.endsOn) : null;
  switch (e.status) {
    case "ended":
      return { tone: "red", chip: "Unsupported", text: ends ? `Security support ended ${ends}.` : "No longer supported." };
    case "soon":
      return { tone: "amber", chip: `${e.daysLeft} days left`, text: `Security support ends ${ends}.` };
    case "approaching":
      return { tone: "blue", chip: `${e.daysLeft} days left`, text: `Security support ends ${ends}.` };
    case "ok":
      return { tone: "green", chip: "Supported", text: `Security support until ${ends}.` };
    case "no-date":
      return { tone: "green", chip: "Supported", text: "No end date announced." };
    default:
      return null;
  }
}

export function DependenciesPanel() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [refreshing, setRefreshing] = useState(false);
  const q = useQuery({
    queryKey: KEY,
    queryFn: () => apiFetch<DependencyReport>(ENDPOINT),
    staleTime: 5 * 60_000,
  });

  async function refresh() {
    setRefreshing(true);
    try {
      const report = await apiFetch<DependencyReport>(ENDPOINT, { method: "POST" });
      queryClient.setQueryData(KEY, report);
      if (report.throttled) toast.info("Checked less than a minute ago", "Showing that check. Try again in a minute.");
      else toast.success("Checked again");
    } catch (err) {
      toast.error("Couldn't check again", err instanceof Error ? err.message : undefined);
    } finally {
      setRefreshing(false);
    }
  }

  if (q.isLoading) {
    return (
      <SettingsCard number="01" title="Dependencies">
        <LoadingState label="Asking npm about every package and checking support dates. The first look takes a few seconds…" />
      </SettingsCard>
    );
  }
  if (q.error || !q.data) {
    return (
      <SettingsCard number="01" title="Dependencies">
        <p className="text-sm text-[var(--text-3)]">{q.error instanceof Error ? q.error.message : "This didn't load."}</p>
      </SettingsCard>
    );
  }

  const r = q.data;
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="min-w-0 text-xs text-[var(--text-3)]">
          Checked <span style={MONO}>{formatRelative(r.checkedAt)}</span>
          {" · "}
          {r.snapshot.source === "image"
            ? "versions from the running image"
            : r.snapshot.source === "repo"
              ? "versions from this checkout's lockfile (no image snapshot here)"
              : "no version snapshot found"}
          {r.build.commit ? (
            <>
              {" · build "}
              <span style={MONO}>{r.build.commit.slice(0, 7)}</span>
            </>
          ) : null}
        </p>
        <button
          type="button"
          className="app-button app-button-secondary app-button-sm"
          onClick={() => void refresh()}
          disabled={refreshing}
        >
          <ArrowPathIcon className={cn("h-4 w-4", refreshing && "animate-spin")} aria-hidden />
          {refreshing ? "Checking…" : "Refresh"}
        </button>
      </div>

      {r.snapshot.error ? (
        <p className="rounded-[10px] border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-700">{r.snapshot.error}</p>
      ) : null}

      <Summary report={r} />
      <Runtime items={r.runtime} />
      <Security report={r} />
      <Packages packages={r.packages} />
    </div>
  );
}

function Stat({ value, label, tone }: { value: number; label: string; tone?: "danger" | "warning" }) {
  return (
    <div className="min-w-0 rounded-[10px] border border-[var(--border-2)] bg-[var(--surface-0)] px-4 py-3">
      <p
        className={cn(
          "text-[32px] leading-[1.1] tabular-nums",
          value > 0 && tone === "danger" ? "text-red-700" : value > 0 && tone === "warning" ? "text-amber-700" : "text-[var(--text-1)]",
        )}
        style={{ fontFamily: "var(--font-display)" }}
      >
        {value}
      </p>
      <p className="widget-data-label mt-1">{label}</p>
    </div>
  );
}

function Summary({ report: r }: { report: DependencyReport }) {
  const s = r.summary;
  const heldBack = r.packages.filter((p) => p.heldBack && p.group !== "current").length;
  const closing = r.runtime.filter((i) => i.eol && (i.eol.status === "soon" || i.eol.status === "ended"));
  return (
    <SettingsCard number="01" title="Summary" right={<span>{s.total} direct dependencies</span>}>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <Stat value={s.advisories.production} label="Advisories in production" tone="danger" />
        <Stat value={s.advisories.total - s.advisories.production} label="Dev-only advisories" tone="warning" />
        <Stat value={s.major} label="Major behind" tone="warning" />
        <Stat value={s.minorPatch} label="Minor / patch behind" />
        <Stat value={s.current} label="Up to date" />
      </div>
      <ul className="mt-4 space-y-1.5 text-sm text-[var(--text-2)]">
        {r.advisoryCheck === "failed" ? (
          <li>The advisory check didn&apos;t answer, so these counts aren&apos;t a clean bill of health.</li>
        ) : null}
        {closing.map((i) => (
          <li key={i.id} className="flex flex-wrap items-center gap-2">
            <Badge tone={i.eol!.status === "ended" ? "red" : "amber"}>{i.eol!.status === "ended" ? "Unsupported" : `${i.eol!.daysLeft} days`}</Badge>
            <span>
              {i.label} {i.eol!.cycle}: {eolLine(i.eol!)?.text}
            </span>
          </li>
        ))}
        {s.unknown > 0 ? <li>{s.unknown} couldn&apos;t be checked this time.</li> : null}
        {heldBack > 0 ? <li>{heldBack} behind on purpose; each says why below.</li> : null}
      </ul>
    </SettingsCard>
  );
}

function Runtime({ items }: { items: RuntimeItem[] }) {
  return (
    <SettingsCard number="02" title="Runtime & infrastructure">
      <ul className="divide-y divide-[var(--border-2)]">
        {items.map((i) => {
          const eol = i.eol ? eolLine(i.eol) : null;
          const newerPatch = i.eol?.latestInCycle && i.version && i.eol.latestInCycle !== i.version ? i.eol.latestInCycle : null;
          return (
            <li key={i.id} className="grid gap-2 py-3 first:pt-0 last:pb-0 sm:grid-cols-[minmax(0,180px)_minmax(0,1fr)] sm:gap-4">
              <div className="min-w-0">
                <p className="text-sm font-medium text-[var(--text-1)]">{i.label}</p>
                <p className="text-xs text-[var(--text-4)]">{i.source}</p>
              </div>
              <div className="min-w-0 space-y-1">
                <p className="break-words text-sm text-[var(--text-1)]" style={MONO}>
                  {i.version ?? "Unknown"}
                </p>
                {i.detail ? (
                  <p className="break-words text-xs text-[var(--text-3)]" style={MONO}>
                    {i.detail}
                  </p>
                ) : null}
                {i.error ? <p className="text-xs text-[var(--text-3)]">{i.error}</p> : null}
                {eol ? (
                  <p className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-2)]">
                    <Badge tone={eol.tone}>{eol.chip}</Badge>
                    <span>{eol.text}</span>
                    {i.eol?.activeSupportEndsOn ? (
                      <span className="text-[var(--text-4)]">Active support until {formatDay(i.eol.activeSupportEndsOn)}.</span>
                    ) : null}
                    {newerPatch ? <span className="text-[var(--text-4)]">{newerPatch} is out on this line.</span> : null}
                    {i.eol?.newestCycle && i.eol.cycle && i.eol.newestCycle !== i.eol.cycle ? (
                      <span className="text-[var(--text-4)]">Newest line: {i.eol.newestCycle}.</span>
                    ) : null}
                    <a href={i.eol!.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-[var(--brand-700)] hover:underline">
                      Dates
                      <ArrowTopRightOnSquareIcon className="h-3 w-3" aria-hidden />
                    </a>
                  </p>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
    </SettingsCard>
  );
}

type AdvisoryKey = "severity" | "package" | "reaches";
const ADVISORY_KEYS = ["severity", "package", "reaches"] as const;

function Security({ report: r }: { report: DependencyReport }) {
  const { sort, sortBy } = useStoredSort<AdvisoryKey>("foundry.settings.dependencies.advisories.sort", ADVISORY_KEYS);
  const rows = useMemo(() => {
    if (!sort) return r.advisories;
    const value = (a: AdvisoryRow): SortValue =>
      sort.key === "severity" ? SEVERITY_RANK[a.severity] : sort.key === "package" ? a.name : a.dev ? 1 : 0;
    return sortRows(r.advisories, value, sort.dir);
  }, [r.advisories, sort]);

  const right =
    r.advisoryCheck === "failed" ? (
      <span>Couldn&apos;t check</span>
    ) : (
      <span>
        {r.summary.advisories.total} {r.summary.advisories.total === 1 ? "advisory" : "advisories"}
      </span>
    );

  return (
    <SettingsCard number="03" title="Security" right={right}>
      {r.advisoryCheck === "failed" ? (
        <p className="text-sm text-[var(--text-3)]">
          npm&apos;s advisory service didn&apos;t answer. That isn&apos;t the same as no advisories: try Refresh in a minute.
        </p>
      ) : r.advisories.length === 0 ? (
        <p className="text-sm text-[var(--text-3)]">No known advisories against any installed version, direct or indirect.</p>
      ) : (
        <>
          <p className="mb-3 text-sm text-[var(--text-3)]">
            Every installed package is checked, not only the ones in package.json, because most of these arrive through another package.
          </p>
          <div className="app-table-shell overflow-x-auto">
            <table className="app-table min-w-[760px]">
              <thead>
                <tr>
                  <SortHeader label="Severity" k="severity" sort={sort} onSort={sortBy} className="w-[110px]" />
                  <SortHeader label="Package" k="package" sort={sort} onSort={sortBy} className="w-[200px]" />
                  <th>Advisory</th>
                  <SortHeader label="Reaches" k="reaches" sort={sort} onSort={sortBy} className="w-[120px]" />
                  <th className="w-[180px]">Comes in through</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((a) => (
                  <tr key={`${a.id}-${a.name}`}>
                    <td>
                      <Badge tone={SEVERITY_TONE[a.severity]}>{a.severity}</Badge>
                    </td>
                    <td>
                      <p className="font-medium text-[var(--text-1)]">{a.name}</p>
                      <p className="text-xs text-[var(--text-3)]" style={MONO}>
                        {a.versions.join(", ")}
                      </p>
                    </td>
                    <td>
                      {a.url ? (
                        <a href={a.url} target="_blank" rel="noreferrer" className="text-[var(--brand-700)] hover:underline">
                          {a.title}
                        </a>
                      ) : (
                        a.title
                      )}
                      <p className="mt-0.5 text-xs text-[var(--text-4)]">
                        Affects <span style={MONO}>{a.range}</span>
                        {a.fixedIn ? (
                          <>
                            {" · fixed in "}
                            <span style={MONO}>{a.fixedIn}</span>
                          </>
                        ) : null}
                      </p>
                    </td>
                    <td>{a.dev ? <Badge tone="neutral">Dev only</Badge> : <Badge tone="amber">Production</Badge>}</td>
                    <td className="text-xs text-[var(--text-2)]">
                      {a.direct ? "Direct dependency" : a.via.filter((v) => v !== a.name).join(", ") || "Unknown"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </SettingsCard>
  );
}

type Filter = "all" | "security" | "major" | "minor-patch" | "current" | "unknown";
type PackageKey = "package" | "installed" | "latest" | "behind";
const PACKAGE_KEYS = ["package", "installed", "latest", "behind"] as const;

function Packages({ packages }: { packages: PackageRow[] }) {
  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");
  const { sort, sortBy } = useStoredSort<PackageKey>("foundry.settings.dependencies.packages.sort", PACKAGE_KEYS);

  const counts = useMemo(() => {
    const c: Record<Filter, number> = { all: packages.length, security: 0, major: 0, "minor-patch": 0, current: 0, unknown: 0 };
    for (const p of packages) if (p.group !== "local") c[p.group] += 1;
    return c;
  }, [packages]);

  const rows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    const shown = packages.filter(
      (p) => (filter === "all" || p.group === filter) && (!needle || p.name.toLowerCase().includes(needle)),
    );
    if (!sort) return shown;
    const value = (p: PackageRow): SortValue =>
      sort.key === "package"
        ? p.name
        : sort.key === "installed"
          ? p.installed
          : sort.key === "latest"
            ? p.latest
            : BUMP_RANK[p.bump];
    return sortRows(shown, value, sort.dir);
  }, [packages, filter, search, sort]);

  const options = (
    [
      ["all", "All"],
      ["security", "Security"],
      ["major", "Major"],
      ["minor-patch", "Minor & patch"],
      ["current", "Up to date"],
      ["unknown", "Couldn't check"],
    ] as const
  )
    .filter(([v]) => v === "all" || counts[v] > 0)
    .map(([value, label]) => ({ value, label, count: counts[value] }));

  return (
    <SettingsCard number="04" title="Packages" right={<span>{packages.length} in package.json</span>}>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <Segmented label="Show" value={filter} onChange={setFilter} options={options} className="max-w-full flex-wrap" />
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Find a package"
          aria-label="Find a package"
          className="app-input-compact w-full sm:w-56"
        />
      </div>
      <div className="app-table-shell overflow-x-auto">
        <table className="app-table min-w-[720px]">
          <thead>
            <tr>
              <SortHeader label="Package" k="package" sort={sort} onSort={sortBy} />
              <SortHeader label="Installed" k="installed" sort={sort} onSort={sortBy} className="w-[140px]" />
              <SortHeader label="Latest" k="latest" sort={sort} onSort={sortBy} className="w-[140px]" />
              <SortHeader label="Behind" k="behind" sort={sort} onSort={sortBy} className="w-[130px]" />
              <th className="w-[150px]">Notes</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={5} className="text-sm text-[var(--text-3)]">
                  Nothing matches.
                </td>
              </tr>
            ) : (
              rows.map((p) => (
                <tr key={p.name}>
                  <td>
                    <p className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-[var(--text-1)]">{p.name}</span>
                      {p.dev ? <Badge tone="neutral">Dev</Badge> : null}
                      {p.advisoryCount > 0 ? (
                        <Badge tone={SEVERITY_TONE[p.worstSeverity ?? "low"]} title="Advisories against this package or something it pulls in">
                          {p.advisoryCount} {p.advisoryCount === 1 ? "advisory" : "advisories"}
                        </Badge>
                      ) : null}
                    </p>
                    {p.heldBack ? (
                      <p className="mt-0.5 text-xs text-[var(--text-3)]">
                        <span className="font-medium text-[var(--text-2)]">Held back on purpose:</span> {p.heldBack}
                      </p>
                    ) : null}
                    {p.error ? <p className="mt-0.5 text-xs text-[var(--text-3)]">{p.error}</p> : null}
                  </td>
                  <td className="text-sm" style={MONO}>
                    {p.installed ?? "—"}
                  </td>
                  <td className="text-sm" style={MONO}>
                    {p.latest ?? "—"}
                    {p.latestTag ? (
                      <span className="block text-[11px] text-[var(--text-4)]" title={p.npmLatest ? `npm's latest tag is ${p.npmLatest}` : undefined}>
                        {p.latestTag} tag
                      </span>
                    ) : p.latest?.includes("-") && !p.installed?.includes("-") ? (
                      // npm's `latest` tag itself points at a pre-release (prisma's CLI did, Dec 2026).
                      <span className="block text-[11px] text-[var(--text-4)]">a pre-release</span>
                    ) : null}
                  </td>
                  <td>
                    <Badge tone={bumpTone(p)}>{bumpWord(p)}</Badge>
                  </td>
                  <td className="text-xs">
                    <span className="flex flex-wrap gap-x-3 gap-y-1">
                      {p.releasesUrl ? (
                        <a href={p.releasesUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-[var(--brand-700)] hover:underline">
                          Releases
                          <ArrowTopRightOnSquareIcon className="h-3 w-3" aria-hidden />
                        </a>
                      ) : null}
                      <a href={p.npmUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-[var(--brand-700)] hover:underline">
                        npm
                        <ArrowTopRightOnSquareIcon className="h-3 w-3" aria-hidden />
                      </a>
                    </span>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-xs text-[var(--text-4)]">
        {GROUP_LABEL.security} first, then {GROUP_LABEL.major.toLowerCase()}, {GROUP_LABEL["minor-patch"].toLowerCase()} and{" "}
        {GROUP_LABEL.current.toLowerCase()}. Click a column to sort; click it again to reverse.
      </p>
    </SettingsCard>
  );
}
