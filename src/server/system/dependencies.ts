/**
 * Settings → Dependencies (§247): what Foundry runs on and what's out of date, assembled live so
 * nobody has to run an audit by hand.
 *
 * - **Installed** versions come from the snapshot baked into the image at build time
 *   (`deploy/dependency-snapshot.ts`), so they are what production runs, not what a checkout says.
 *   In dev, the repo's own package.json + lockfile.
 * - **Latest** versions and **advisories** come from the public npm registry; **support windows**
 *   from endoflife.date. Only package names and versions are sent.
 * - Cached in memory for 12 hours (10 minutes if anything failed). Refresh bypasses the cache,
 *   at most once a minute.
 *
 * Every external call degrades to "couldn't check" for its own row. Nothing here throws to the
 * route except a bug.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { prisma } from "@/lib/prisma";
import { advisoriesByDirect, advisoryQuery, mapAdvisories, severityRank } from "@/server/system/advisories";
import { eolInfo } from "@/server/system/eol";
import { heldBackReason } from "@/server/system/held-back";
import {
  fetchBulkAdvisories,
  fetchDistTags,
  fetchEolCycles,
  fetchRepository,
  mapLimit,
  npmPageUrl,
  releasesUrl,
  type EolCycle,
  type FetchLike,
} from "@/server/system/registry";
import { classifyBump, pickTarget, type Bump } from "@/server/system/semver";
import {
  baseImageFromDockerfile,
  buildDependencySnapshot,
  databaseImageFromCompose,
  isDependencySnapshot,
  type DependencySnapshot,
} from "@/server/system/snapshot";
import type { AdvisoryRow, DependencyReport, PackageGroup, PackageRow, RuntimeItem } from "@/server/system/types";

export const REGISTRY_CONCURRENCY = 8;
export const CACHE_TTL_MS = 12 * 60 * 60 * 1000;
export const DEGRADED_TTL_MS = 10 * 60 * 1000;
export const REFRESH_MIN_INTERVAL_MS = 60 * 1000;

export interface DatabaseFacts {
  version: string | null;
  full: string | null;
  pgvector: string | null;
  error: string | null;
}

export interface ReportInputs {
  snapshot: DependencySnapshot | null;
  snapshotError: string | null;
  fetchImpl?: FetchLike;
  now?: Date;
  database: () => Promise<DatabaseFacts>;
  nodeVersion?: string;
  osName?: string | null;
  build?: { commit: string | null; builtAt: string | null };
}

const GROUP_ORDER: PackageGroup[] = ["security", "major", "minor-patch", "current", "unknown", "local"];

function groupFor(bump: Bump, hasAdvisory: boolean): PackageGroup {
  if (hasAdvisory) return "security";
  if (bump === "major") return "major";
  if (bump === "minor" || bump === "patch" || bump === "prerelease") return "minor-patch";
  if (bump === "current" || bump === "ahead") return "current";
  return "unknown";
}

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Build the whole report from its inputs. Exported for tests; the route uses getDependencyReport. */
export async function collectDependencyReport(inputs: ReportInputs): Promise<DependencyReport> {
  const now = inputs.now ?? new Date();
  const f = inputs.fetchImpl;
  const snapshot = inputs.snapshot;
  const direct = snapshot?.direct ?? [];
  const checkable = direct.filter((d) => !d.local && d.installed);

  const [lookups, advisoryResult, eolNode, eolNext, eolPg, db] = await Promise.all([
    mapLimit(checkable, REGISTRY_CONCURRENCY, async (d) => {
      try {
        const tags = await fetchDistTags(d.name, f);
        // The releases link is a nicety: its failure leaves the npm link and nothing else.
        const repo = await fetchRepository(d.name, f).catch(() => undefined);
        return { name: d.name, tags, releases: releasesUrl(repo), error: null as string | null };
      } catch (err) {
        return { name: d.name, tags: null, releases: null, error: message(err) };
      }
    }),
    snapshot && snapshot.installed.length > 0
      ? fetchBulkAdvisories(advisoryQuery(snapshot.installed), f)
          .then((res) => ({ rows: mapAdvisories(res, snapshot.installed, direct), ok: true as const }))
          .catch(() => ({ rows: [] as AdvisoryRow[], ok: false as const }))
      : Promise.resolve(null),
    fetchEolCycles("nodejs", f).catch((err): EolCycle[] | Error => new Error(message(err))),
    fetchEolCycles("nextjs", f).catch((err): EolCycle[] | Error => new Error(message(err))),
    fetchEolCycles("postgresql", f).catch((err): EolCycle[] | Error => new Error(message(err))),
    inputs.database().catch((err): DatabaseFacts => ({ version: null, full: null, pgvector: null, error: message(err) })),
  ]);

  const advisories = advisoryResult?.rows ?? [];
  const byDirect = advisoriesByDirect(advisories);
  const lookupByName = new Map(lookups.map((l) => [l.name, l]));

  const packages: PackageRow[] = direct.map((d) => {
    const base = {
      name: d.name,
      range: d.range,
      installed: d.installed,
      dev: d.dev,
      npmUrl: npmPageUrl(d.name),
      heldBack: heldBackReason(d.name),
      advisoryCount: byDirect.get(d.name)?.count ?? 0,
      worstSeverity: byDirect.get(d.name)?.worst ?? null,
    };
    if (d.local) {
      return { ...base, latest: null, latestTag: null, npmLatest: null, bump: "unknown", group: "local", releasesUrl: null, error: null };
    }
    if (!d.installed) {
      return { ...base, latest: null, latestTag: null, npmLatest: null, bump: "unknown", group: groupFor("unknown", base.advisoryCount > 0), releasesUrl: null, error: "Not in the lockfile." };
    }
    const l = lookupByName.get(d.name);
    if (!l || !l.tags) {
      return {
        ...base,
        latest: null,
        latestTag: null,
        npmLatest: null,
        bump: "unknown",
        group: groupFor("unknown", base.advisoryCount > 0),
        releasesUrl: null,
        error: `Couldn't check the npm registry${l?.error ? ` (${l.error})` : ""}.`,
      };
    }
    const target = pickTarget(d.installed, l.tags);
    const bump = classifyBump(d.installed, target?.version);
    return {
      ...base,
      latest: target?.version ?? null,
      latestTag: target && target.tag !== "latest" ? target.tag : null,
      npmLatest: l.tags.latest ?? null,
      bump,
      group: groupFor(bump, base.advisoryCount > 0),
      releasesUrl: l.releases,
      error: target ? null : "The registry lists no latest version.",
    };
  });

  packages.sort(
    (a, b) =>
      GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group) ||
      (a.group === "security" && b.group === "security"
        ? severityRank(a.worstSeverity ?? "low") - severityRank(b.worstSeverity ?? "low")
        : 0) ||
      Number(a.dev) - Number(b.dev) ||
      a.name.localeCompare(b.name),
  );

  const nodeVersion = inputs.nodeVersion ?? process.version;
  const nextVersion = direct.find((d) => d.name === "next")?.installed ?? null;
  const eolOf = (product: string, version: string | null, cycles: EolCycle[] | Error) =>
    cycles instanceof Error
      ? eolInfo(product, version, null, now, `Couldn't check endoflife.date (${cycles.message}).`)
      : eolInfo(product, version, cycles, now);

  const runtime: RuntimeItem[] = [
    {
      id: "node",
      label: "Node.js",
      version: nodeVersion.replace(/^v/, ""),
      source: "The running process",
      detail: `${process.platform}/${process.arch}`,
      eol: eolOf("nodejs", nodeVersion, eolNode),
      error: null,
    },
    {
      id: "next",
      label: "Next.js",
      version: nextVersion,
      source: snapshot?.source === "image" ? "The image's lockfile" : "The repo's lockfile",
      detail: null,
      eol: eolOf("nextjs", nextVersion, eolNext),
      error: nextVersion ? null : "Not found in the snapshot.",
    },
    {
      id: "postgres",
      label: "PostgreSQL",
      version: db.version,
      source: "The database server",
      detail: db.full,
      eol: eolOf("postgresql", db.version, eolPg),
      error: db.error && !db.version ? `Couldn't ask the database (${db.error}).` : null,
    },
    {
      id: "pgvector",
      label: "pgvector",
      version: db.pgvector,
      source: "pg_extension",
      detail: db.pgvector ? null : db.error ? null : "The extension isn't installed in this database.",
      eol: null,
      error: db.error && !db.version ? "Couldn't ask the database." : null,
    },
    {
      id: "base-image",
      label: "App image",
      version: snapshot?.baseImage ?? null,
      source: "Dockerfile, first FROM",
      detail: inputs.osName ?? null,
      eol: null,
      error: snapshot?.baseImage ? null : "Not recorded in the snapshot.",
    },
    {
      id: "db-image",
      label: "Database image",
      version: snapshot?.databaseImage ?? null,
      source: "docker-compose.yml",
      detail: null,
      eol: null,
      error: snapshot?.databaseImage ? null : "Not recorded in the snapshot.",
    },
  ];

  const count = (g: PackageGroup) => packages.filter((p) => p.group === g).length;
  const sev = { critical: 0, high: 0, moderate: 0, low: 0 };
  for (const a of advisories) sev[a.severity] += 1;

  return {
    checkedAt: now.toISOString(),
    snapshot: {
      source: snapshot?.source ?? null,
      generatedAt: snapshot?.generatedAt ?? null,
      error: inputs.snapshotError,
    },
    build: inputs.build ?? { commit: null, builtAt: null },
    summary: {
      total: packages.length,
      security: count("security"),
      major: count("major"),
      minorPatch: count("minor-patch"),
      current: count("current"),
      unknown: count("unknown"),
      advisories: { ...sev, total: advisories.length, production: advisories.filter((a) => !a.dev).length },
    },
    packages,
    advisories,
    advisoryCheck: advisoryResult === null ? "skipped" : advisoryResult.ok ? "ok" : "failed",
    runtime,
  };
}

/** True when anything couldn't be checked, so the report is cached for minutes, not hours. */
export function isDegraded(r: DependencyReport): boolean {
  return (
    r.advisoryCheck !== "ok" ||
    r.packages.some((p) => p.error !== null) ||
    r.runtime.some((i) => i.error !== null || Boolean(i.eol?.error))
  );
}

// ── Defaults: the snapshot on disk, the real database, the real network ──────────────────────

async function readJson(path: string): Promise<unknown> {
  return JSON.parse(await readFile(path, "utf8"));
}

async function readTextOrNull(path: string): Promise<string | null> {
  try {
    return await readFile(path, "utf8");
  } catch {
    return null;
  }
}

/** The image's snapshot; failing that (dev), one built from the checkout's own lockfile. */
export async function loadSnapshot(cwd = process.cwd()): Promise<{ snapshot: DependencySnapshot | null; error: string | null }> {
  const path = process.env.DEPENDENCY_SNAPSHOT_PATH || join(cwd, "dependency-snapshot.json");
  let buildNote: string | null = null;
  try {
    const data = await readJson(path);
    if (isDependencySnapshot(data)) return { snapshot: data, error: null };
    // The build script's placeholder says why it couldn't write a snapshot.
    const reason = (data as { error?: unknown } | null)?.error;
    if (typeof reason === "string") buildNote = reason;
  } catch {
    // Not baked in (dev, or an image built before §247): fall through to the checkout.
  }
  try {
    const [pkg, lock] = await Promise.all([readJson(join(cwd, "package.json")), readJson(join(cwd, "package-lock.json"))]);
    const [dockerfile, compose] = await Promise.all([readTextOrNull(join(cwd, "Dockerfile")), readTextOrNull(join(cwd, "docker-compose.yml"))]);
    const snapshot = buildDependencySnapshot(pkg as never, lock as never, {
      source: "repo",
      baseImage: dockerfile ? baseImageFromDockerfile(dockerfile) : null,
      databaseImage: compose ? databaseImageFromCompose(compose) : null,
    });
    return { snapshot, error: null };
  } catch (err) {
    return {
      snapshot: null,
      error: buildNote
        ? `This image has no dependency snapshot: ${buildNote}`
        : `No dependency snapshot in this build, and no lockfile to read (${message(err)}).`,
    };
  }
}

async function databaseFacts(): Promise<DatabaseFacts> {
  let version: string | null = null;
  let full: string | null = null;
  let pgvector: string | null = null;
  let error: string | null = null;
  try {
    const rows = await prisma.$queryRaw<{ version: string; full: string }[]>`SELECT current_setting('server_version') AS version, version() AS full`;
    version = rows[0]?.version ?? null;
    full = rows[0]?.full ?? null;
  } catch (err) {
    error = message(err).split("\n")[0].slice(0, 200);
  }
  if (!error) {
    try {
      const rows = await prisma.$queryRaw<{ extversion: string }[]>`SELECT extversion FROM pg_extension WHERE extname = 'vector'`;
      pgvector = rows[0]?.extversion ?? null;
    } catch (err) {
      error = message(err).split("\n")[0].slice(0, 200);
    }
  }
  return { version, full, pgvector, error };
}

/** PRETTY_NAME from /etc/os-release: "Alpine Linux v3.22" in the image, null on a Mac. */
async function osName(): Promise<string | null> {
  const text = await readTextOrNull("/etc/os-release");
  const m = text ? /^PRETTY_NAME="?([^"\n]+)"?$/m.exec(text) : null;
  return m ? m[1] : null;
}

let cached: { report: DependencyReport; at: number; ttl: number } | null = null;
let inflight: Promise<DependencyReport> | null = null;
let lastRunAt = 0;

/**
 * The cached report, or a fresh one. `force` (Refresh) skips the cache, but not more than once a
 * minute: a second press inside that window gets the last report back marked `throttled`.
 */
export async function getDependencyReport(opts: { force?: boolean } = {}): Promise<DependencyReport> {
  if (inflight) return inflight;
  const nowMs = Date.now();
  if (cached && !opts.force && nowMs - cached.at < cached.ttl) return cached.report;
  if (cached && opts.force && nowMs - lastRunAt < REFRESH_MIN_INTERVAL_MS) return { ...cached.report, throttled: true };
  lastRunAt = nowMs;
  inflight = (async () => {
    const [{ snapshot, error }, os] = await Promise.all([loadSnapshot(), osName()]);
    const report = await collectDependencyReport({
      snapshot,
      snapshotError: error,
      database: databaseFacts,
      osName: os,
      build: { commit: process.env.COMMIT_SHA || null, builtAt: process.env.BUILD_TIME || null },
    });
    cached = { report, at: Date.now(), ttl: isDegraded(report) ? DEGRADED_TTL_MS : CACHE_TTL_MS };
    return report;
  })().finally(() => {
    inflight = null;
  });
  return inflight;
}

/** Tests only. */
export function resetDependencyReportCache(): void {
  cached = null;
  inflight = null;
  lastRunAt = 0;
}

