import { builtinModules } from "node:module";
import { posix } from "node:path";
import { CATEGORIES } from "@/server/pulse-checks/categories";
import { isVendoredPath } from "@/server/pulse-checks/native-mobile";
import { escapePackageName, mapLimit } from "@/server/system/registry";
import type { PulseScanCheckInput } from "@/types/pulse";
import type { LockedPackage } from "./dependencies";
import { extractImports } from "./structure";

/**
 * Which npm packages the code imports, and which of those the project never asked for.
 *
 * An import nobody declared works by luck, because some other library happens to bring the
 * package in, or not at all. And a name that isn't on the npm registry is worse than broken: AI
 * assistants invent plausible package names, and anyone may register one and have it installed.
 */

export interface PackageUse {
  name: string;
  spec: string;
  /** Loaded inside try/catch, so the code expects it may not be there. */
  optional: boolean;
}
export interface FileImports {
  path: string;
  uses: PackageUse[];
  /** Every package named in an import of any kind, types included. */
  named: string[];
  /** Modules this file declares itself (`declare module "x"`). */
  declares: string[];
}

const PACKAGE_NAME = /^(?:@[a-z0-9][a-z0-9._-]{0,100}\/)?[a-z0-9][a-z0-9._-]{0,150}$/i;
const BUILTIN = new Set(builtinModules);

/** "lodash/fp" → "lodash", "@a/b/c" → "@a/b". Null for a path, a URL or an alias. */
export function packageOf(spec: string): string | null {
  const s = spec.replace(/[?#].*$/, "");
  if (!s || /^[./~#$]|^@\/|:|[\s\\!]/.test(s)) return null;
  const parts = s.split("/");
  const name = s.startsWith("@") ? (parts[1] ? `${parts[0]}/${parts[1]}` : null) : parts[0];
  if (!name || !PACKAGE_NAME.test(name) || BUILTIN.has(name) || BUILTIN.has(s)) return null;
  return name;
}

/** The script inside a component file. The markup around it would confuse the reader. */
function scriptOf(path: string, text: string): string {
  if (/\.(?:vue|svelte)$/i.test(path)) {
    const out: string[] = [];
    for (let at = text.indexOf("<script"); at !== -1; at = text.indexOf("<script", at + 7)) {
      const open = text.indexOf(">", at);
      const close = open === -1 ? -1 : text.indexOf("</script", open);
      if (close === -1) break;
      out.push(text.slice(open + 1, close));
    }
    return out.join("\n");
  }
  if (/\.astro$/i.test(path)) return /^\s*---\r?\n/.test(text) ? text.slice(text.indexOf("---") + 3, text.indexOf("\n---", 4)) : "";
  if (/\.mdx$/i.test(path)) return (text.match(/^import .{1,300}$/gm) ?? []).join("\n");
  return text;
}

export function importUses(path: string, text: string): Pick<FileImports, "uses" | "named" | "declares"> {
  const code = scriptOf(path, text);
  const ts = !/\.[cm]?jsx?$/i.test(path);
  const optional = new Set<string>();
  for (const m of code.matchAll(/\btry\s*\{[^{}]{0,300}?\b(?:require|import)(?:\.resolve)?\(\s*["']([^"'\n]{1,200})["']/g)) optional.add(m[1]);
  for (const m of code.matchAll(/\bimport\(\s*["']([^"'\n]{1,200})["']\s*\)\s*\.catch\b/g)) optional.add(m[1]);
  const uses = new Map<string, PackageUse>();
  if (!/\.d\.[cm]?ts$/i.test(path)) {
    for (const spec of extractImports(path, /x$/i.test(path) ? "tsx" : ts ? "typescript" : "javascript", code)) {
      const name = packageOf(spec);
      if (!name) continue;
      const prev = uses.get(name);
      if (prev) prev.optional &&= optional.has(spec);
      else uses.set(name, { name, spec, optional: optional.has(spec) });
    }
  }
  const named = new Set(uses.keys());
  for (const m of code.matchAll(/(?:\bfrom|\bimport|\bimport\(|\brequire\(|\bresolve\(|\breference types=)\s*["']([^"'\n]{1,200})["']/g)) {
    const name = packageOf(m[1]);
    if (name) named.add(name);
  }
  const declares = [...code.matchAll(/\bdeclare\s+module\s+["']([^"'\n]{1,200})["']/g)].map((m) => m[1]);
  return { uses: [...uses.values()], named: [...named], declares };
}

// ── What is declared ─────────────────────────────────────────────────────────

export interface Manifest {
  path: string;
  json: Record<string, unknown>;
}
const record = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const dirOf = (p: string) => (posix.dirname(p) === "." ? "" : posix.dirname(p));
const within = (dir: string, path: string) => dir === "" || path.startsWith(`${dir}/`);

/**
 * Whether the code, or anything that configures it, names a package. Null when the read of the
 * files did not finish: "not imported" is only worth saying after looking everywhere.
 */
export function packageUsage(imports: readonly FileImports[], config: ReadonlyMap<string, string>, manifests: readonly Manifest[], complete: boolean): (name: string) => boolean | null {
  const named = new Set(imports.flatMap((f) => f.named));
  const loose = [...config.values(), ...manifests.map((m) => JSON.stringify({ ...m.json, dependencies: undefined, devDependencies: undefined, optionalDependencies: undefined, peerDependencies: undefined, overrides: undefined, resolutions: undefined, pnpm: undefined }))];
  return (name) => (named.has(name) || loose.some((t) => t.includes(name)) ? true : complete ? false : null);
}

/** Frameworks answer these names themselves, so nobody declares them. */
const PROVIDED = /^(?:server-only|client-only|vscode|electron|bun|k6|aws-sdk|@aws-sdk\/.+|@theme\/.+|@theme-original\/.+|@site\/.+|@generated\/.+|@docusaurus\/.+|@storybook\/.+|@ember\/.+|@glimmer\/.+|@babel\/runtime|react-native-web|expo-.+|@expo\/.+|@react-native\/.+|fbjs|@jest\/globals|vitest|@nuxt\/.+|vue|vue-router|h3|ohash|ufo|defu|ofetch|@vue\/.+)$/;
/** Not part of the running product: tooling, tests, stories, one-off scripts, files served as they are. */
const NOT_PRODUCT =
  /(?:^|\/)(?:tests?|__tests__|__mocks__|mocks?|specs?|e2e|cypress|playwright|fixtures?|__fixtures__|examples?|samples?|demos?|playgrounds?|templates?|starters?|stories|\.storybook|docs?|scripts?|tools?|tooling|bench(?:marks?)?|public|static|\.github|testing|test-utils?|supabase\/functions|\.[\w-]+)\/|\.(?:test|spec|stories|story|bench|cy|e2e|config|conf|setup)\.\w+$|(?:^|\/)(?:gulpfile|gruntfile|webpack[\w.-]*|rollup[\w.-]*|jest[\w.-]*|vitest[\w.-]*|karma[\w.-]*|\.[\w.-]+)\.\w+$|\.d\.[cm]?ts$/i;

export interface Undeclared {
  name: string;
  path: string;
  /** Another library happens to bring it in. */
  inLockfile: boolean;
}

export interface UndeclaredInput {
  imports: readonly FileImports[];
  config: ReadonlyMap<string, string>;
  manifests: readonly Manifest[];
  files: readonly string[];
  locked: readonly Pick<LockedPackage, "ecosystem" | "name">[];
  /** The file an import means, through tsconfig paths and workspaces. */
  resolve: (file: string, spec: string) => string | null;
}

/**
 * Packages product code imports that no package.json in the repository declares. One declared by
 * a sibling workspace is left alone: they install together, and it is a tidiness question. Pure.
 */
export function undeclaredImports(input: UndeclaredInput): Undeclared[] {
  const manifests = input.manifests.map((m) => ({
    dir: dirOf(m.path),
    name: typeof m.json.name === "string" ? m.json.name : "",
    declared: new Set(["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"].flatMap((k) => Object.keys(record(m.json[k])))),
  }));
  if (manifests.length === 0) return [];
  const workspaces = new Set(manifests.map((m) => m.name).filter(Boolean));
  const declared = new Set(manifests.flatMap((m) => [...m.declared]));
  const locked = new Set(input.locked.filter((p) => p.ecosystem === "npm").map((p) => p.name));
  const ambient = input.imports.flatMap((f) => f.declares);
  const virtual = new Set(ambient.map((d) => packageOf(d) ?? d));
  const config = [...input.config.values()];
  // A folder or file of the same name means a base-URL import ("components/Button"), not a package.
  const local = new Set<string>();
  for (const f of input.files) {
    const parts = f.split("/");
    for (const p of parts.slice(0, -1)) local.add(p);
    local.add(parts.at(-1)!.replace(/\.[^.]+$/, ""));
  }
  const found = new Map<string, Undeclared>();
  for (const f of [...input.imports].sort((a, b) => a.path.localeCompare(b.path))) {
    if (NOT_PRODUCT.test(f.path) || isVendoredPath(f.path)) continue;
    if (!manifests.some((m) => within(m.dir, f.path))) continue; // a script beside no package.json: nothing says how it is installed
    for (const u of f.uses) {
      if (u.optional || found.has(u.name) || workspaces.has(u.name) || virtual.has(u.name) || PROVIDED.test(u.name)) continue;
      if (declared.has(u.name)) continue;
      const first = u.name.split("/")[0];
      if (local.has(first) || (u.name.startsWith("@") && local.has(first.slice(1)) && !locked.has(u.name))) continue;
      if (config.some((t) => t.includes(`"${u.name}`) || t.includes(`'${u.name}`))) continue; // an alias, or an import map
      if (input.resolve(f.path, u.spec)) continue;
      found.set(u.name, { name: u.name, path: f.path, inLockfile: locked.has(u.name) });
    }
  }
  return [...found.values()];
}

// ── The check ────────────────────────────────────────────────────────────────

const MAX_LOOKUPS = 25;

/**
 * Which names the public npm registry has never heard of. Scopes the project sends to its own
 * registry are not asked about: a private name is not ours to publish, and 404 is what it would say.
 */
export async function missingFromRegistry(names: readonly string[], npmrc: string, fetchImpl: typeof fetch = fetch): Promise<Map<string, "exists" | "missing" | "unknown">> {
  const out = new Map<string, "exists" | "missing" | "unknown">();
  const privateDefault = /^\s*registry\s*=\s*(?!https:\/\/registry\.(?:npmjs\.org|yarnpkg\.com))/m.test(npmrc);
  const scopes = new Set([...npmrc.matchAll(/^\s*(@[\w.-]+):registry\s*=/gm)].map((m) => m[1].toLowerCase()));
  const ask: string[] = [];
  for (const n of names) {
    if (privateDefault || scopes.has(n.split("/")[0].toLowerCase()) || ask.length >= MAX_LOOKUPS) out.set(n, "unknown");
    else ask.push(n);
  }
  await mapLimit(ask, 6, async (n) => {
    try {
      const res = await fetchImpl(`https://registry.npmjs.org/${escapePackageName(n)}`, { method: "HEAD", signal: AbortSignal.timeout(8_000) });
      out.set(n, res.ok ? "exists" : res.status === 404 ? "missing" : "unknown");
    } catch {
      out.set(n, "unknown");
    }
  });
  return out;
}

const list = (xs: readonly string[], max = 5) => xs.slice(0, max).join(", ") + (xs.length > max ? ` and ${xs.length - max} more` : "");

export function undeclaredCheck(found: readonly Undeclared[], registry: ReadonlyMap<string, "exists" | "missing" | "unknown">, read: { complete: boolean; files: number }): PulseScanCheckInput {
  const base = { category: CATEGORIES.SECURITY, checkKey: "dependency_undeclared_imports", label: "Every package the code uses is declared" } as const;
  if (found.length === 0) {
    return read.complete && read.files > 0
      ? { ...base, status: "PASS", confidence: "HIGH", detail: `Every npm package imported in ${read.files.toLocaleString("en-GB")} code files is listed in package.json.` }
      : { ...base, status: "INCONCLUSIVE", confidence: "LOW", detail: `Pulse read ${read.files.toLocaleString("en-GB")} code files before it ran out of time, so it can't say every package is listed.` };
  }
  const where = (u: Undeclared) => `${u.name} (${u.path})`;
  const invented = found.filter((u) => registry.get(u.name) === "missing" && !u.inLockfile);
  const absent = found.filter((u) => !u.inLockfile && !invented.includes(u));
  const lucky = found.filter((u) => u.inLockfile);
  const parts: string[] = [];
  if (invented.length > 0) parts.push(`${list(invented.map(where))}: ${invented.length === 1 ? "this name does" : "these names do"} not exist on the npm registry. The import can't work, and anyone could register the name and have their code installed.`);
  if (absent.length > 0) parts.push(`${list(absent.map(where))}: imported, but not in package.json or the lockfile, so a fresh install won't have ${absent.length === 1 ? "it" : "them"}.`);
  if (lucky.length > 0) parts.push(`${list(lucky.map(where))}: not in package.json. ${lucky.length === 1 ? "It works" : "They work"} only because another library brings ${lucky.length === 1 ? "it" : "them"} in, and an upgrade could take ${lucky.length === 1 ? "it" : "them"} away.`);
  return {
    ...base,
    status: invented.length > 0 ? "FAIL" : "WARN",
    severity: invented.length > 0 ? "HIGH" : absent.length > 0 ? "MEDIUM" : "LOW",
    confidence: invented.length > 0 ? "HIGH" : "MEDIUM",
    confidenceReason: "Read from the imports in the code and every package.json above each file. A build tool that supplies a package itself can't always be seen.",
    detail: parts.join(" "),
    evidence: found.slice(0, 10).map(where).join("; "),
  };
}
