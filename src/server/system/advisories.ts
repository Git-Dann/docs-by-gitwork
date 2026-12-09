/**
 * Advisories against what is actually installed (§247): every package in the lockfile, direct or
 * not, because the ones that matter usually arrive transitively (echarts via
 * @casualoffice/sheets, effect via prisma). Pure: the network call lives in registry.ts.
 */
import { fixedIn, satisfies } from "@/server/system/semver";
import type { BulkAdvisoryResponse } from "@/server/system/registry";
import type { SnapshotDirect, SnapshotInstalled } from "@/server/system/snapshot";
import type { AdvisoryRow, Severity } from "@/server/system/types";

export const SEVERITY_ORDER: Severity[] = ["critical", "high", "moderate", "low"];

export function severityRank(s: Severity): number {
  return SEVERITY_ORDER.indexOf(s);
}

/** npm says "info" and occasionally nothing; both read as low. */
export function normaliseSeverity(s: string | undefined): Severity {
  const v = (s ?? "").toLowerCase();
  return v === "critical" || v === "high" || v === "moderate" ? v : v === "medium" ? "moderate" : "low";
}

/** The request body: each package name with every version installed. Names and versions only. */
export function advisoryQuery(installed: readonly SnapshotInstalled[]): Record<string, string[]> {
  const q: Record<string, string[]> = {};
  for (const p of installed) {
    const list = (q[p.name] ??= []);
    if (!list.includes(p.version)) list.push(p.version);
  }
  return q;
}

/**
 * Match the endpoint's answer back to installed copies. An advisory is kept only for versions in
 * its range (the endpoint may answer for a package as a whole); a range we can't read is kept, as
 * the cautious answer. Production beats dev: one non-dev copy makes the advisory a production one.
 */
export function mapAdvisories(
  response: BulkAdvisoryResponse,
  installed: readonly SnapshotInstalled[],
  direct: readonly SnapshotDirect[],
): AdvisoryRow[] {
  const directNames = new Set(direct.map((d) => d.name));
  const byName = new Map<string, SnapshotInstalled[]>();
  for (const p of installed) {
    const list = byName.get(p.name) ?? [];
    list.push(p);
    byName.set(p.name, list);
  }

  const rows: AdvisoryRow[] = [];
  for (const [name, advisories] of Object.entries(response ?? {})) {
    const copies = byName.get(name) ?? [];
    if (!Array.isArray(advisories)) continue;
    for (const a of advisories) {
      const range = a.vulnerable_versions ?? "*";
      const affected = copies.filter((c) => satisfies(c.version, range) !== false);
      if (affected.length === 0) continue;
      const versions = [...new Set(affected.map((c) => c.version))];
      rows.push({
        id: a.id,
        title: a.title?.trim() || `Advisory for ${name}`,
        url: a.url ?? null,
        severity: normaliseSeverity(a.severity),
        name,
        versions,
        range,
        fixedIn: fixedIn(versions[0], range),
        dev: affected.every((c) => c.dev),
        direct: directNames.has(name),
        via: [...new Set(affected.flatMap((c) => c.via))].sort(),
      });
    }
  }
  // Worst first; production ahead of dev within a severity; then by name.
  return rows.sort(
    (x, y) =>
      severityRank(x.severity) - severityRank(y.severity) ||
      Number(x.dev) - Number(y.dev) ||
      x.name.localeCompare(y.name),
  );
}

/** For each direct dependency: how many advisories it is responsible for, and the worst one. */
export function advisoriesByDirect(rows: readonly AdvisoryRow[]): Map<string, { count: number; worst: Severity }> {
  const out = new Map<string, { count: number; worst: Severity }>();
  for (const a of rows) {
    const owners = new Set([...(a.direct ? [a.name] : []), ...a.via]);
    for (const name of owners) {
      const cur = out.get(name);
      if (!cur) out.set(name, { count: 1, worst: a.severity });
      else out.set(name, { count: cur.count + 1, worst: severityRank(a.severity) < severityRank(cur.worst) ? a.severity : cur.worst });
    }
  }
  return out;
}
