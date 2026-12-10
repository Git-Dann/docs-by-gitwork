/**
 * The shape of Settings → Dependencies (§248), shared by the server that builds it and the panel
 * that draws it. Types only.
 */
import type { Bump } from "@/server/system/semver";

export type Severity = "critical" | "high" | "moderate" | "low";

/** How a package row is grouped and ordered: security first, then the size of the gap. */
export type PackageGroup = "security" | "major" | "minor-patch" | "current" | "unknown" | "local";

export interface PackageRow {
  name: string;
  /** What package.json asks for. */
  range: string;
  /** What production runs: the lockfile's resolved version. */
  installed: string | null;
  /** The version compared against: `latest`, or the newest tag on the installed line (a beta). */
  latest: string | null;
  /** Which dist-tag `latest` came from, when it isn't "latest" (e.g. "beta"). */
  latestTag: string | null;
  /** npm's own `latest` tag, kept when the comparison used another one. */
  npmLatest: string | null;
  bump: Bump;
  group: PackageGroup;
  dev: boolean;
  npmUrl: string;
  /** GitHub releases, when the package names a GitHub repository. */
  releasesUrl: string | null;
  /** Why this one is deliberately not upgraded, when it's on the curated list. */
  heldBack: string | null;
  /** Advisories against this package or anything it pulls in. */
  advisoryCount: number;
  worstSeverity: Severity | null;
  /** Set when the registry couldn't be asked: the row says "couldn't check" and nothing more. */
  error: string | null;
}

export interface AdvisoryRow {
  id: number | string;
  title: string;
  url: string | null;
  severity: Severity;
  /** The vulnerable package, which is often not one we depend on directly. */
  name: string;
  /** The installed versions inside the vulnerable range. */
  versions: string[];
  range: string;
  /** The first version outside the range, when the range says so plainly. */
  fixedIn: string | null;
  /** True when every affected copy is dev-only: it never reaches the running app. */
  dev: boolean;
  /** True when the vulnerable package is itself in package.json. */
  direct: boolean;
  /** The direct dependencies (or vendored workspaces) that pull it in. */
  via: string[];
}

export type EolStatus = "ended" | "soon" | "approaching" | "ok" | "no-date" | "unknown";

export interface EolInfo {
  product: string;
  /** The release line matched, e.g. "22" or "15". */
  cycle: string | null;
  /** End of security support (endoflife.date "eol"), ISO date. */
  endsOn: string | null;
  /** End of active support, when the product has a separate one (Node's LTS phases). */
  activeSupportEndsOn: string | null;
  status: EolStatus;
  daysLeft: number | null;
  /** The newest release on this line, to compare with what runs. */
  latestInCycle: string | null;
  /** The newest line there is. */
  newestCycle: string | null;
  url: string;
  error: string | null;
}

export interface RuntimeItem {
  id: "node" | "next" | "postgres" | "pgvector" | "base-image" | "db-image";
  label: string;
  version: string | null;
  /** Where the value came from, in a few words. */
  source: string;
  detail: string | null;
  eol: EolInfo | null;
  error: string | null;
}

export interface DependencyReport {
  checkedAt: string;
  /** The build-time snapshot this was read from (or the repo's own lockfile in dev). */
  snapshot: { source: "image" | "repo" | null; generatedAt: string | null; error: string | null };
  /** Commit and build time of the running image, when the deploy passed them in. */
  build: { commit: string | null; builtAt: string | null };
  summary: {
    total: number;
    security: number;
    major: number;
    minorPatch: number;
    current: number;
    unknown: number;
    advisories: Record<Severity, number> & { total: number; production: number };
  };
  packages: PackageRow[];
  advisories: AdvisoryRow[];
  /** "failed" when the advisory endpoint didn't answer: no advisories is then not "none". */
  advisoryCheck: "ok" | "failed" | "skipped";
  runtime: RuntimeItem[];
  /** True when a Refresh was asked for too soon after the last and the cached report came back. */
  throttled?: boolean;
}
