/**
 * The small slice of semver Settings → Dependencies needs (§247): parse, compare, classify a bump,
 * and test a version against an advisory's `vulnerable_versions` range. Pure, no imports, so the
 * build-time snapshot script and the tests can use it without the app.
 *
 * Written here rather than importing `semver` because that is only a transitive dependency, and a
 * direct import of one is how a lockfile change quietly breaks the app.
 */

export interface SemVer {
  major: number;
  minor: number;
  patch: number;
  /** Dot-separated prerelease identifiers, e.g. ["beta", 32]. Empty for a release. */
  prerelease: (string | number)[];
  raw: string;
}

const SEMVER_RE = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

export function parseSemver(input: string | null | undefined): SemVer | null {
  if (!input) return null;
  const m = SEMVER_RE.exec(input.trim());
  if (!m) return null;
  const prerelease = m[4]
    ? m[4].split(".").map((id) => (/^\d+$/.test(id) ? Number(id) : id))
    : [];
  return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]), prerelease, raw: input.trim() };
}

export function isPrerelease(v: string): boolean {
  const p = parseSemver(v);
  return Boolean(p && p.prerelease.length > 0);
}

function comparePrerelease(a: SemVer["prerelease"], b: SemVer["prerelease"]): number {
  // A release outranks any prerelease of the same x.y.z.
  if (a.length === 0 && b.length === 0) return 0;
  if (a.length === 0) return 1;
  if (b.length === 0) return -1;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i];
    const y = b[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    if (x === y) continue;
    if (typeof x === "number" && typeof y === "number") return x < y ? -1 : 1;
    // Numeric identifiers sort before alphanumeric ones.
    if (typeof x === "number") return -1;
    if (typeof y === "number") return 1;
    return x < y ? -1 : 1;
  }
  return 0;
}

/** -1, 0 or 1. Unparseable versions compare equal (callers check parseSemver first). */
export function compareSemver(a: string | SemVer, b: string | SemVer): number {
  const x = typeof a === "string" ? parseSemver(a) : a;
  const y = typeof b === "string" ? parseSemver(b) : b;
  if (!x || !y) return 0;
  if (x.major !== y.major) return x.major < y.major ? -1 : 1;
  if (x.minor !== y.minor) return x.minor < y.minor ? -1 : 1;
  if (x.patch !== y.patch) return x.patch < y.patch ? -1 : 1;
  return comparePrerelease(x.prerelease, y.prerelease);
}

/**
 * How far behind `installed` is from `target`.
 *
 * - `current`: the same version.
 * - `ahead`: installed is newer than the target (a beta on a package whose `latest` tag is older).
 * - `major` / `minor` / `patch`: the first part that differs. Under 0.x the minor is the breaking
 *   part (npm's caret treats 0.17 → 0.19 as incompatible, and so did the audit), so a 0.x minor
 *   change counts as major; under 0.0.x so does the patch.
 * - `prerelease`: only the prerelease differs (5.0.0-beta.31 → 5.0.0-beta.32, or beta → 5.0.0).
 * - `unknown`: either side isn't a version we can read.
 */
export type Bump = "major" | "minor" | "patch" | "prerelease" | "current" | "ahead" | "unknown";

export function classifyBump(installed: string | null | undefined, target: string | null | undefined): Bump {
  const a = parseSemver(installed);
  const b = parseSemver(target);
  if (!a || !b) return "unknown";
  const cmp = compareSemver(a, b);
  if (cmp === 0) return "current";
  if (cmp > 0) return "ahead";
  if (a.major !== b.major) return "major";
  if (a.minor !== b.minor) return a.major === 0 ? "major" : "minor";
  if (a.patch !== b.patch) return a.major === 0 && a.minor === 0 ? "major" : "patch";
  return "prerelease";
}

/**
 * The version to compare an installed one against, given a package's dist-tags.
 *
 * Normally `latest`. But a package installed from another channel (next-auth 5.0.0-beta.32,
 * whose `latest` tag is still 4.x) would otherwise read as "ahead", or as a downgrade. So when the
 * installed version is a prerelease or newer than `latest`, use the newest tag on the installed
 * major that is at least as new as what's installed, and say which tag that was.
 */
export function pickTarget(
  installed: string,
  distTags: Record<string, string> | null | undefined,
): { version: string; tag: string } | null {
  const latest = distTags?.latest;
  const inst = parseSemver(installed);
  if (!inst || !distTags) return latest ? { version: latest, tag: "latest" } : null;
  const offLatest = inst.prerelease.length > 0 || (latest ? compareSemver(installed, latest) > 0 : true);
  if (offLatest) {
    let best: { version: string; tag: string } | null = null;
    for (const [tag, v] of Object.entries(distTags)) {
      const p = parseSemver(v);
      if (!p || p.major !== inst.major || compareSemver(p, inst) < 0) continue;
      if (!best || compareSemver(p, best.version) > 0) best = { version: v, tag };
    }
    if (best) return best;
  }
  return latest ? { version: latest, tag: "latest" } : null;
}

// ── Ranges (an advisory's `vulnerable_versions`) ──────────────────────────────────────────────

type Comparator = { op: "<" | "<=" | ">" | ">=" | "="; v: SemVer };

/** "1", "1.2", "1.x", "1.2.*" → the lowest and the first-excluded version of that x-range. */
function xRange(token: string): { lo: SemVer; hi: SemVer | null } | null {
  const m = /^v?(\d+|[xX*])(?:\.(\d+|[xX*]))?(?:\.(\d+|[xX*]))?$/.exec(token);
  if (!m) return null;
  const wild = (s: string | undefined) => s === undefined || /^[xX*]$/.test(s);
  if (wild(m[1])) return { lo: parseSemver("0.0.0")!, hi: null };
  const major = Number(m[1]);
  if (wild(m[2])) return { lo: parseSemver(`${major}.0.0`)!, hi: parseSemver(`${major + 1}.0.0-0`)! };
  const minor = Number(m[2]);
  if (wild(m[3])) return { lo: parseSemver(`${major}.${minor}.0`)!, hi: parseSemver(`${major}.${minor + 1}.0-0`)! };
  return null;
}

function parseComparatorSet(set: string): Comparator[] | null {
  // Normalise ">= 1.2.3" to ">=1.2.3" so whitespace only separates comparators.
  const s = set.trim().replace(/(<=|>=|<|>|=)\s+/g, "$1");
  if (s === "" || s === "*") return [];
  const hyphen = /^(\S+)\s+-\s+(\S+)$/.exec(s);
  if (hyphen) {
    const lo = parseSemver(hyphen[1]);
    const hi = parseSemver(hyphen[2]);
    return lo && hi ? [{ op: ">=", v: lo }, { op: "<=", v: hi }] : null;
  }
  const out: Comparator[] = [];
  for (const token of s.split(/\s+/)) {
    const m = /^(<=|>=|<|>|=)?(.+)$/.exec(token);
    if (!m) return null;
    const op = (m[1] ?? "=") as Comparator["op"];
    const v = parseSemver(m[2]);
    if (v) {
      out.push({ op, v });
      continue;
    }
    const x = xRange(m[2]);
    if (!x) return null;
    if (op === "=") {
      out.push({ op: ">=", v: x.lo });
      if (x.hi) out.push({ op: "<", v: x.hi });
    } else if (op === "<" || op === ">=") {
      out.push({ op, v: x.lo });
    } else if (op === "<=") {
      if (x.hi) out.push({ op: "<", v: x.hi });
    } else if (x.hi) {
      out.push({ op: ">=", v: x.hi });
    } else {
      return null;
    }
  }
  return out;
}

function test(c: Comparator, v: SemVer): boolean {
  const cmp = compareSemver(v, c.v);
  switch (c.op) {
    case "<":
      return cmp < 0;
    case "<=":
      return cmp <= 0;
    case ">":
      return cmp > 0;
    case ">=":
      return cmp >= 0;
    default:
      return cmp === 0;
  }
}

/**
 * Does `version` fall inside `range`? Covers what advisories actually use: `<6.1.0`,
 * `>=0.11.0 <=0.18.1`, `>= 1.0.0 < 1.2.3`, `||` unions, hyphen and x-ranges, `*`.
 *
 * Prereleases are compared plainly (node-semver would skip them unless asked): for an advisory,
 * "5.0.0-beta.3 is below <5.0.0" is the safe reading.
 *
 * Returns null when the range can't be read, so a caller can choose the cautious answer.
 */
export function satisfies(version: string, range: string): boolean | null {
  const v = parseSemver(version);
  if (!v) return null;
  let readable = false;
  for (const set of range.split("||")) {
    const comps = parseComparatorSet(set);
    if (!comps) continue;
    readable = true;
    if (comps.every((c) => test(c, v))) return true;
  }
  return readable ? false : null;
}

/** For the comparator set that matches `version`, the `<X` bound if there is one: "fixed in X". */
export function fixedIn(version: string, range: string): string | null {
  const v = parseSemver(version);
  if (!v) return null;
  for (const set of range.split("||")) {
    const comps = parseComparatorSet(set);
    if (!comps || !comps.every((c) => test(c, v))) continue;
    const upper = comps.find((c) => c.op === "<");
    return upper && upper.v.prerelease.length === 0 ? upper.v.raw.replace(/^v/, "") : null;
  }
  return null;
}
