import { lstat, readFile } from "node:fs/promises";
import { join, posix } from "node:path";
import { isExampleOrFixturePath, isVendoredPath } from "@/server/pulse-checks/native-mobile";
import type { PulseScanCheckInput } from "@/types/pulse";
import type { LockedPackage } from "./dependencies";
import { endOfLifeCheck, eolCyclesFor, isPinFile, runtimePins } from "./end-of-life";
import type { EveryFile } from "./every-file";
import { outsideSources, registrySourceCheck, type OutsideSource } from "./library-upkeep";
import { lockfileFamily } from "./lock-family";
import { missingFromRegistry, undeclaredCheck, undeclaredImports, type Manifest } from "./package-imports";
import { buildImportConfig, jsImportResolver } from "./structure";

/** The checks about what a project runs on, read from one checkout. */

/** The short files that say how the project is set up: manifests, version pins, tsconfig, .npmrc. */
export async function setupFiles(dir: string, files: string[]): Promise<Map<string, string>> {
  const wanted = files
    // A package kept in the repository under vendor/ is still one of its own workspaces.
    .filter((f) => (/(?:^|\/)package\.json$/.test(f) && !/(?:^|\/)node_modules\//.test(f)) || !isVendoredPath(f) && (isPinFile(f) || /(?:^|\/)(?:\.npmrc|(?:ts|js)config(?:\.[\w-]+)?\.json)$/.test(f)))
    .sort((a, b) => a.split("/").length - b.split("/").length)
    .slice(0, 800);
  const read = await Promise.all(wanted.map(async (f) => {
    const at = join(dir, f);
    const st = await lstat(at).catch(() => null);
    return st?.isFile() && st.size <= 512_000 ? ([f, await readFile(at, "utf8").catch(() => "")] as const) : null;
  }));
  return new Map(read.filter((x): x is readonly [string, string] => x !== null));
}

export function manifestsIn(texts: ReadonlyMap<string, string>): Manifest[] {
  return [...texts].filter(([p]) => posix.basename(p) === "package.json").flatMap(([path, text]) => {
    try {
      const json = JSON.parse(text) as unknown;
      return json && typeof json === "object" && !Array.isArray(json) ? [{ path, json: json as Record<string, unknown> }] : [];
    } catch {
      return [];
    }
  });
}

/** Support dates, undeclared imports, and libraries that don't come from the registry. */
export async function projectLibraryChecks(i: {
  dir: string; files: string[]; texts: Map<string, string>; manifests: Manifest[]; every: EveryFile | null; locked: LockedPackage[];
}): Promise<PulseScanCheckInput[]> {
  const out: PulseScanCheckInput[] = [];
  const pins = runtimePins(new Map([...i.texts].filter(([p]) => isPinFile(p))), i.locked);
  // A project in none of these languages has nothing to be told about them.
  if (pins.length > 0 || i.files.some((f) => /(?:^|\/)(?:package\.json|composer\.json|Gemfile|requirements[\w.-]*\.txt|pyproject\.toml)$/.test(f) && !isVendoredPath(f) && !isExampleOrFixturePath(f))) {
    out.push(endOfLifeCheck(pins, await eolCyclesFor(pins), new Date()));
  }
  if (i.every && i.every.imports.length > 0 && i.manifests.length > 0) {
    const resolve = jsImportResolver(i.files, buildImportConfig((p) => i.texts.get(p) ?? null, i.files));
    const found = undeclaredImports({ imports: i.every.imports, config: i.every.config, manifests: i.manifests, files: i.files, locked: i.locked, resolve });
    const npmrc = [...i.texts].filter(([p]) => posix.basename(p) === ".npmrc").map(([, t]) => t).join("\n");
    const registry = await missingFromRegistry(found.filter((u) => !u.inLockfile).map((u) => u.name), npmrc);
    out.push(undeclaredCheck(found, registry, { complete: i.every.complete, files: i.every.imports.length }));
  }
  const sources: OutsideSource[] = [];
  const lockfiles = { read: [] as string[], unread: [] as string[] };
  for (const f of i.files) {
    if (isVendoredPath(f) || isExampleOrFixturePath(f) || !["npm", "yarn", "pnpm"].includes(lockfileFamily(f) ?? "")) continue;
    const st = await lstat(join(i.dir, f)).catch(() => null);
    const text = st?.isFile() && st.size <= 30 * 1024 * 1024 ? await readFile(join(i.dir, f), "utf8").catch(() => null) : null;
    if (text === null) { lockfiles.unread.push(f); continue; }
    lockfiles.read.push(f);
    sources.push(...outsideSources(f, text));
  }
  const source = registrySourceCheck(sources, lockfiles);
  if (source) out.push(source);
  return out;
}
