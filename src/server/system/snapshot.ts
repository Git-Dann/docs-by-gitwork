/**
 * What Foundry was built with: every direct dependency at the version the lockfile resolved, and
 * every installed package (direct or not) for the advisory check. §248.
 *
 * Built at image build time by `deploy/dependency-snapshot.ts` and baked into the image, because
 * the running container has no package-lock.json (the standalone output doesn't carry it), and
 * reading node_modules there would miss the packages Next bundled away. In dev the same function
 * runs on the repo's own package.json + lockfile.
 *
 * Pure and import-free on purpose: the build script runs it with tsx outside the app.
 */

export interface SnapshotDirect {
  name: string;
  /** The range package.json asks for, e.g. "^15.5.29". */
  range: string;
  /** What the lockfile resolved it to — what `npm ci` installs, so what production runs. */
  installed: string | null;
  dev: boolean;
  /** A workspace package (the vendored editor) — not on the registry, so never checked there. */
  local: boolean;
}

export interface SnapshotInstalled {
  name: string;
  version: string;
  /** Present only in dev trees. Production-only is the one that matters for the running app. */
  dev: boolean;
  /** Direct dependencies that pull this package in (itself, when it is one). */
  via: string[];
}

export interface DependencySnapshot {
  version: 1;
  generatedAt: string;
  /** "image" when baked at build time, "repo" when read from the checkout at runtime (dev). */
  source: "image" | "repo";
  lockfileVersion: number | null;
  /** The app image's base, from the Dockerfile's first FROM, when it was readable. */
  baseImage: string | null;
  /** The database image configured in docker-compose.yml, when it was readable. */
  databaseImage: string | null;
  direct: SnapshotDirect[];
  installed: SnapshotInstalled[];
}

interface LockEntry {
  name?: string;
  version?: string;
  dev?: boolean;
  link?: boolean;
  resolved?: string;
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  peerDependenciesMeta?: Record<string, { optional?: boolean }>;
  devDependencies?: Record<string, string>;
}

/** Required peers only: an optional one (@prisma/client → prisma) is the consumer's choice, not a pull. */
function requiredPeers(e: LockEntry | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, range] of Object.entries(e?.peerDependencies ?? {})) {
    if (!e?.peerDependenciesMeta?.[name]?.optional) out[name] = range;
  }
  return out;
}

export interface PackageJsonLike {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

export interface LockfileLike {
  lockfileVersion?: number;
  packages?: Record<string, LockEntry>;
}

/** "node_modules/a/node_modules/@b/c" → "@b/c"; a workspace path has no name in its key. */
function nameFromKey(key: string): string | null {
  const i = key.lastIndexOf("node_modules/");
  return i === -1 ? null : key.slice(i + "node_modules/".length);
}

/** The directories Node searches for `dep` from a package at `key`, nearest first. */
function candidates(key: string, dep: string): string[] {
  const parts = key === "" ? [] : key.split("/");
  const out: string[] = [];
  for (let n = parts.length; n >= 0; n--) {
    // Never look inside a "node_modules" directory itself (…/node_modules/node_modules/x).
    if (n > 0 && parts[n - 1] === "node_modules") continue;
    const dir = parts.slice(0, n).join("/");
    out.push(dir ? `${dir}/node_modules/${dep}` : `node_modules/${dep}`);
  }
  return out;
}

/**
 * Turn package.json + package-lock.json (v2/v3, which carry a flat `packages` map) into a snapshot.
 * Resolution follows Node's own: from a package's folder, up through each parent's node_modules,
 * following workspace links. That is how `via` knows the katex in the vendored editor arrives
 * through @casualoffice/docs, not from the root.
 */
export function buildDependencySnapshot(
  pkg: PackageJsonLike,
  lock: LockfileLike | null,
  meta: { source: DependencySnapshot["source"]; generatedAt?: string; baseImage?: string | null; databaseImage?: string | null } = { source: "repo" },
): DependencySnapshot {
  const packages = lock?.packages ?? {};

  const resolve = (fromKey: string, dep: string): string | null => {
    for (const k of candidates(fromKey, dep)) {
      const e = packages[k];
      if (!e) continue;
      if (e.link && e.resolved && packages[e.resolved]) return e.resolved;
      return k;
    }
    return null;
  };

  const versionAt = (key: string | null): string | null => {
    if (key === null) return null;
    const e = packages[key];
    return e?.version ?? null;
  };

  const directNames = new Map<string, { range: string; dev: boolean }>();
  for (const [name, range] of Object.entries(pkg.dependencies ?? {})) directNames.set(name, { range, dev: false });
  for (const [name, range] of Object.entries(pkg.devDependencies ?? {})) {
    if (!directNames.has(name)) directNames.set(name, { range, dev: true });
  }

  const direct: SnapshotDirect[] = [];
  // Walk the graph from each direct dependency to learn which ones pull each package in.
  const viaByKey = new Map<string, Set<string>>();
  const walk = (key: string, name: string) => {
    const seen = new Set<string>([key]);
    const queue = [key];
    while (queue.length) {
      const k = queue.shift()!;
      const set = viaByKey.get(k) ?? new Set<string>();
      set.add(name);
      viaByKey.set(k, set);
      const e = packages[k];
      // npm 7+ installs peers, and a workspace's own devDependencies are installed with it.
      const deps = {
        ...(e?.dependencies ?? {}),
        ...(e?.optionalDependencies ?? {}),
        ...requiredPeers(e),
        ...(k.includes("node_modules/") ? {} : (e?.devDependencies ?? {})),
      };
      for (const d of Object.keys(deps)) {
        const r = resolve(k, d);
        if (r !== null && !seen.has(r)) {
          seen.add(r);
          queue.push(r);
        }
      }
    }
  };
  for (const [name, { range, dev }] of directNames) {
    const linkEntry = packages[`node_modules/${name}`];
    const key = resolve("", name);
    const local = Boolean(linkEntry?.link) || /^(file|link|workspace):/.test(range);
    direct.push({ name, range, installed: versionAt(key), dev, local });
    if (key !== null) walk(key, name);
  }
  // npm workspaces (the vendored editor, §225) are linked in without being listed as dependencies,
  // so walk from each one too: the katex the editor brings in is "via @casualoffice/docs".
  for (const [key, e] of Object.entries(packages)) {
    if (key === "" || key.includes("node_modules/") || !e.name) continue;
    if (!directNames.has(e.name)) walk(key, e.name);
  }
  direct.sort((a, b) => a.name.localeCompare(b.name));

  // Every installed copy from the registry. Workspace sources (keys outside node_modules) and
  // links are ours, so the registry's advisories don't describe them.
  const installed: SnapshotInstalled[] = [];
  for (const [key, e] of Object.entries(packages)) {
    if (key === "" || e.link || !e.version) continue;
    const name = e.name ?? nameFromKey(key);
    if (!name || !key.includes("node_modules/")) continue;
    installed.push({ name, version: e.version, dev: Boolean(e.dev), via: [...(viaByKey.get(key) ?? [])].sort() });
  }
  installed.sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));

  return {
    version: 1,
    generatedAt: meta.generatedAt ?? new Date().toISOString(),
    source: meta.source,
    lockfileVersion: typeof lock?.lockfileVersion === "number" ? lock.lockfileVersion : null,
    baseImage: meta.baseImage ?? null,
    databaseImage: meta.databaseImage ?? null,
    direct,
    installed,
  };
}

/** The first `FROM image[:tag]` in a Dockerfile, without any `AS stage`. */
export function baseImageFromDockerfile(dockerfile: string): string | null {
  const m = /^\s*FROM\s+(?:--platform=\S+\s+)?(\S+)/im.exec(dockerfile);
  return m ? m[1] : null;
}

/** The image of the compose service named `db` (Postgres), when the file names one. */
export function databaseImageFromCompose(compose: string): string | null {
  const block = /^\s{2}db:\s*$([\s\S]*?)(?=^\s{2}\S|(?![\s\S]))/m.exec(compose);
  const m = block ? /^\s+image:\s*["']?([^\s"']+)/m.exec(block[1]) : null;
  return m ? m[1] : null;
}

/** A snapshot read back from disk, checked enough to trust its shape. */
export function isDependencySnapshot(value: unknown): value is DependencySnapshot {
  if (!value || typeof value !== "object") return false;
  const v = value as Partial<DependencySnapshot>;
  return v.version === 1 && Array.isArray(v.direct) && Array.isArray(v.installed) && typeof v.generatedAt === "string";
}
