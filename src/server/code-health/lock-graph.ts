import { lockfileFamily } from "./lock-family";

/**
 * Who brings a library in, and whether it is only there for development.
 *
 * A lockfile is a graph: the project names its own libraries, and each of those names more.
 * Walking it from the project's own `dependencies` says what reaches a production install, and
 * walking it backwards from one library says which of the project's own choices pulled it in.
 * That is what turns "40 vulnerable packages" into "upgrade these 3".
 *
 * Only what the file states is reported. A library no walk reached is `null` (not known), and
 * callers treat that as production: calling a live library "development only" is the mistake
 * that would hurt.
 */

export interface LockNode {
  name: string;
  version: string;
  /** Ids of the libraries it needs. */
  deps: string[];
}

export interface LockGraph {
  nodes: Map<string, LockNode>;
  /** The project's own choices. */
  roots: { id: string; dev: boolean }[];
}

const FIELDS = ["dependencies", "devDependencies", "optionalDependencies"] as const;
const nv = (name: string, version: string) => `${name}@${version}`;

function splitAt(spec: string): [string, string] | null {
  const at = spec.indexOf("@", 1);
  return at > 0 ? [spec.slice(0, at), spec.slice(at + 1)] : null;
}
const unquote = (s: string) => s.trim().replace(/^(["'])(.*)\1$/, "$2");

// ── package-lock.json ────────────────────────────────────────────────────────

interface NpmEntry {
  name?: string; version?: string; link?: boolean; resolved?: string;
  dependencies?: Record<string, string>; devDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>; peerDependencies?: Record<string, string>;
}
interface NpmV1 { version?: string; requires?: Record<string, string> | boolean; dependencies?: Record<string, NpmV1> }

/** lockfileVersion 1 as the flat, path-keyed form later versions use, so there is one walk. */
function flattenV1(deps: Record<string, NpmV1> | undefined, prefix: string, out: Record<string, NpmEntry>): void {
  for (const [name, d] of Object.entries(deps ?? {})) {
    const key = `${prefix}node_modules/${name}`;
    out[key] = { version: d?.version, dependencies: d?.requires && typeof d.requires === "object" ? d.requires : {} };
    flattenV1(d?.dependencies, `${key}/`, out);
  }
}

export function npmLockGraph(text: string, manifest: string | null): LockGraph | null {
  const lock = JSON.parse(text) as { packages?: Record<string, NpmEntry>; dependencies?: Record<string, NpmV1> };
  let entries = lock.packages;
  if (!entries) {
    if (!lock.dependencies || !manifest) return null;
    entries = {};
    flattenV1(lock.dependencies, "", entries);
    entries[""] = JSON.parse(manifest) as NpmEntry;
  }
  const has = (k: string) => Object.prototype.hasOwnProperty.call(entries, k);
  // Node's own lookup: the nearest node_modules, then each one further up.
  const resolve = (from: string, name: string): string | null => {
    let at = from;
    for (;;) {
      const key = at ? `${at}/node_modules/${name}` : `node_modules/${name}`;
      if (has(key)) return entries![key].link && entries![key].resolved !== undefined ? entries![key].resolved! : key;
      if (!at) return null;
      const cut = at.lastIndexOf("/node_modules/");
      if (cut >= 0) at = at.slice(0, cut);
      else at = ""; // out of a nested package or a workspace folder, to the top
    }
  };
  const graph: LockGraph = { nodes: new Map(), roots: [] };
  for (const [key, e] of Object.entries(entries)) {
    if (!e || e.link) continue;
    const own = !key.includes("node_modules/");
    const deps = { ...(own ? {} : e.peerDependencies), ...e.optionalDependencies, ...e.dependencies };
    if (own) {
      for (const [field, dev] of [["dependencies", false], ["optionalDependencies", false], ["devDependencies", true]] as const) {
        for (const n of Object.keys(e[field] ?? {})) {
          const id = resolve(key, n);
          if (id?.includes("node_modules/")) graph.roots.push({ id, dev });
        }
      }
      continue;
    }
    const name = e.name ?? key.slice(key.lastIndexOf("node_modules/") + "node_modules/".length);
    graph.nodes.set(key, {
      name, version: e.version ?? "",
      deps: Object.keys(deps).map((n) => resolve(key, n)).filter((x): x is string => x !== null),
    });
  }
  return graph;
}

// ── yarn.lock ────────────────────────────────────────────────────────────────

export function yarnLockGraph(text: string, manifests: readonly string[]): LockGraph | null {
  if (manifests.length === 0) return null;
  const bySpec = new Map<string, string>();
  const byName = new Map<string, Set<string>>();
  const wants = new Map<string, [string, string][]>();
  const graph: LockGraph = { nodes: new Map(), roots: [] };
  let specs: string[] = [];
  let version = "";
  let deps: [string, string][] = [];
  let inDeps = false;
  const flush = () => {
    const first = specs[0] ? splitAt(specs[0]) : null;
    if (first && version && !/@workspace:/.test(specs[0])) {
      // An alias ("a@npm:b@1") is known by the name it is asked for; the audit names the real one.
      const alias = /^npm:(@?[^@]+)@/.exec(first[1]);
      const name = alias ? alias[1] : first[0];
      const id = nv(name, version);
      graph.nodes.set(id, { name, version, deps: [] });
      for (const s of specs) bySpec.set(s, id);
      byName.set(first[0], (byName.get(first[0]) ?? new Set()).add(id));
      wants.set(id, deps);
    }
    specs = []; version = ""; deps = []; inDeps = false;
  };
  for (const raw of text.split(/\r?\n/)) {
    if (!raw.trim() || raw.trimStart().startsWith("#")) continue;
    if (!/^\s/.test(raw)) {
      flush();
      specs = raw.replace(/:\s*$/, "").split(",").map((s) => s.trim().replace(/^"|"$/g, "")).filter(Boolean);
      continue;
    }
    const indent = raw.length - raw.trimStart().length;
    if (indent === 2) {
      inDeps = /^ {2}(?:optionalDependencies|dependencies):\s*$/.test(raw);
      const v = /^ {2}version:?\s+(\S+)\s*$/.exec(raw);
      if (v) version = unquote(v[1]);
      continue;
    }
    if (inDeps && indent === 4) {
      const m = /^("[^"]+"|[^\s:"]+):?\s+(\S.*)$/.exec(raw.trim());
      if (m) deps.push([unquote(m[1]), unquote(m[2])]);
    }
  }
  flush();
  const find = (name: string, range: string): string | null => {
    const hit = bySpec.get(`${name}@${range}`) ?? bySpec.get(`${name}@npm:${range}`);
    if (hit) return hit;
    // `resolutions` can rewrite a range, so the exact one is not listed. One version is no guess.
    const all = byName.get(name);
    return all?.size === 1 ? [...all][0] : null;
  };
  for (const [id, list] of wants) {
    graph.nodes.get(id)!.deps = list.map(([n, r]) => find(n, r)).filter((x): x is string => x !== null);
  }
  for (const m of manifests) {
    let pkg: Partial<Record<(typeof FIELDS)[number], Record<string, string>>>;
    try { pkg = JSON.parse(m) as typeof pkg; } catch { continue; }
    for (const f of FIELDS) {
      for (const [n, r] of Object.entries(pkg[f] ?? {})) {
        const id = find(n, String(r));
        if (id) graph.roots.push({ id, dev: f === "devDependencies" });
      }
    }
  }
  return graph;
}

// ── pnpm-lock.yaml ───────────────────────────────────────────────────────────

/** "/a@1.2.3(b@1)", "a@1.2.3", "/a/1.2.3_b", and a bare "1.2.3" for `name` → "a@1.2.3". */
function pnpmId(raw: string, name: string | null): string | null {
  const s = unquote(raw).replace(/\(.*$/, "").replace(/^\//, "");
  if (/^(?:link|file|workspace|portal):/.test(s)) return null;
  if (/^\d/.test(s)) return name ? nv(name, s.replace(/_.*$/, "")) : null;
  const at = splitAt(s);
  if (at && /^\d/.test(at[1])) return nv(at[0], at[1].replace(/_.*$/, ""));
  const slash = s.lastIndexOf("/");
  return slash > 0 && /^\d/.test(s.slice(slash + 1)) ? nv(s.slice(0, slash), s.slice(slash + 1).replace(/_.*$/, "")) : null;
}

export function pnpmLockGraph(text: string): LockGraph | null {
  const graph: LockGraph = { nodes: new Map(), roots: [] };
  let section = "";
  let node: LockNode | null = null;
  let field = "";
  let fieldIndent = -1;
  let pending: string | null = null;
  const addNode = (id: string) => {
    const existing = graph.nodes.get(id);
    if (existing) return existing;
    const [name, version] = splitAt(id)!;
    const n: LockNode = { name, version, deps: [] };
    graph.nodes.set(id, n);
    return n;
  };
  for (const raw of text.split(/\r?\n/)) {
    if (!raw.trim() || raw.trimStart().startsWith("#")) continue;
    const indent = raw.length - raw.trimStart().length;
    const line = raw.trim();
    const isField = /^(dependencies|devDependencies|optionalDependencies):$/.exec(line);
    if (indent === 0) {
      section = line.replace(/:.*$/, "");
      node = null; pending = null;
      field = isField ? isField[1] : "";
      fieldIndent = isField ? 0 : -1;
      continue;
    }
    if ((section === "packages" || section === "snapshots") && indent === 2) {
      const id = pnpmId(line.replace(/:(?:\s*\{\})?$/, ""), null);
      node = id ? addNode(id) : null;
      field = "";
      continue;
    }
    if (isField) { field = isField[1]; fieldIndent = indent; pending = null; continue; }
    if (field && indent <= fieldIndent) { field = ""; continue; }
    if (!field) continue;
    const m = /^("[^"]+"|'[^']+'|[^\s:'"]+):(?:\s+(\S.*))?$/.exec(line);
    if (!m) continue;
    if (section === "packages" || section === "snapshots") {
      if (node && indent === fieldIndent + 2 && m[2]) {
        const id = pnpmId(m[2], unquote(m[1]));
        if (id && !node.deps.includes(id)) node.deps.push(id);
      }
      continue;
    }
    const root = (value: string, name: string) => {
      const id = pnpmId(value, name);
      if (id) graph.roots.push({ id, dev: field === "devDependencies" });
    };
    if (indent === fieldIndent + 2) {
      if (m[2]) root(m[2], unquote(m[1]));
      else pending = unquote(m[1]);
    } else if (indent === fieldIndent + 4 && pending && m[1] === "version" && m[2]) root(m[2], pending);
  }
  return graph.roots.length > 0 ? graph : null;
}

export function lockGraph(path: string, text: string, manifests: { beside: string | null; all: readonly string[] }): LockGraph | null {
  try {
    switch (lockfileFamily(path)) {
      case "npm": return npmLockGraph(text, manifests.beside);
      case "yarn": return yarnLockGraph(text, manifests.all);
      case "pnpm": return pnpmLockGraph(text);
      default: return null;
    }
  } catch {
    return null; // the audit still has the versions; only "who brought it in" is lost
  }
}

// ── Reading the graph ────────────────────────────────────────────────────────

export interface Reach {
  /** "name@version" → development only (true), in a production install (false). Absent: not known. */
  dev: Map<string, boolean>;
  direct: Set<string>;
  /** The project's own libraries that bring this one in, the production ones first. */
  via(name: string, version: string): string[];
}

export function readGraph(graph: LockGraph): Reach {
  const reachedFrom = (dev: boolean) => {
    const seen = new Set<string>();
    const queue = graph.roots.filter((r) => r.dev === dev).map((r) => r.id);
    while (queue.length) {
      const id = queue.pop()!;
      if (seen.has(id)) continue;
      seen.add(id);
      for (const d of graph.nodes.get(id)?.deps ?? []) if (!seen.has(d)) queue.push(d);
    }
    return seen;
  };
  const prod = reachedFrom(false);
  const devOnly = reachedFrom(true);
  const dev = new Map<string, boolean>();
  const ids = new Map<string, string[]>();
  const usedBy = new Map<string, string[]>();
  for (const [id, n] of graph.nodes) {
    const key = nv(n.name, n.version);
    ids.set(key, [...(ids.get(key) ?? []), id]);
    if (prod.has(id)) dev.set(key, false);
    else if (devOnly.has(id) && dev.get(key) !== false) dev.set(key, true);
    for (const d of n.deps) usedBy.set(d, [...(usedBy.get(d) ?? []), id]);
  }
  const rootDev = new Map<string, boolean>();
  for (const r of graph.roots) rootDev.set(r.id, r.dev && rootDev.get(r.id) !== false);
  const keyOf = (id: string) => { const n = graph.nodes.get(id); return n ? nv(n.name, n.version) : id; };
  return {
    dev,
    direct: new Set([...rootDev.keys()].map(keyOf)),
    via(name, version) {
      const found = new Map<string, boolean>();
      const seen = new Set<string>();
      const queue = [...(ids.get(nv(name, version)) ?? [])];
      const start = new Set(queue);
      while (queue.length) {
        const id = queue.shift()!;
        if (seen.has(id)) continue;
        seen.add(id);
        if (rootDev.has(id) && !start.has(id)) {
          const n = graph.nodes.get(id);
          if (n) found.set(n.name, rootDev.get(id)! && found.get(n.name) !== false);
        }
        queue.push(...(usedBy.get(id) ?? []));
      }
      return [...found].sort((a, b) => Number(a[1]) - Number(b[1])).map(([n]) => n);
    },
  };
}

/** For lockfiles that are lists, not graphs: what they say themselves about development-only. */
export function statedDev(path: string, text: string): Map<string, boolean> {
  const out = new Map<string, boolean>();
  const set = (name: string, version: string | undefined, dev: boolean) => {
    if (version) out.set(nv(name, version), dev && out.get(nv(name, version)) !== false);
  };
  const py = (n: string) => n.toLowerCase().replace(/[-_.]+/g, "-");
  try {
    switch (lockfileFamily(path)) {
      case "pipfile": {
        const lock = JSON.parse(text) as Record<string, Record<string, { version?: string }>>;
        for (const [s, dev] of [["default", false], ["develop", true]] as const) {
          for (const [n, e] of Object.entries(lock[s] ?? {})) set(py(n), e?.version?.replace(/^=+/, ""), dev);
        }
        break;
      }
      case "composer": {
        const lock = JSON.parse(text) as Record<string, { name: string; version?: string }[]>;
        for (const [s, dev] of [["packages", false], ["packages-dev", true]] as const) {
          for (const p of lock[s] ?? []) set(p.name, p.version?.replace(/^v(?=\d)/, ""), dev);
        }
        break;
      }
      case "poetry": {
        for (const block of text.split(/^\[\[package\]\]$/m).slice(1)) {
          const name = /^name = "([^"]+)"/m.exec(block)?.[1];
          const version = /^version = "([^"]+)"/m.exec(block)?.[1];
          const groups = /^groups = \[([^\]]*)\]/m.exec(block)?.[1] ?? /^category = ("[^"]+")/m.exec(block)?.[1];
          if (name && version && groups) set(py(name), version, !groups.includes('"main"'));
        }
        break;
      }
      case "requirements": {
        if (!/requirements[-_.](?:dev|develop|development|tests?|testing|lint|docs?|ci)\.txt$|(?:^|\/)docs?\/requirements/i.test(path)) break;
        for (const m of text.matchAll(/^([A-Za-z0-9][\w.-]*)(?:\[[^\]\n]*\])?\s*===?\s*([^\s;,#]+)/gm)) set(py(m[1]), m[2], true);
        break;
      }
    }
  } catch { /* not readable: nothing is stated */ }
  return out;
}
