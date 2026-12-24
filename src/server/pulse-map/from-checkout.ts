import { squash } from "@/lib/pulse-map/squash";
import { lstat, readFile } from "node:fs/promises";
import { join } from "node:path";
import { buildProductMap } from "@/lib/pulse-map/build";
import { readRouteGuards, withGuards, type RouteGuards } from "@/server/pulse-map/route-guards";
import type { MapRoute, ProductMap } from "@/types/pulse-map";

/**
 * The product map from a full checkout, so every route, setting and model is seen rather than the
 * sample the checks read through GitHub's API. Bounded: a very large repository is part read, and
 * the map says how much.
 */
const SKIP = /(?:^|\/)(?:node_modules|vendor|Pods|dist|build|out|\.next|\.git|coverage)\/|\.min\.|\.(?:test|spec|stories)\.[jt]sx?$|(?:^|\/)(?:__tests__|__mocks__|fixtures|__snapshots__)\//i;
const WANTED = /\.(?:[cm]?[jt]sx?|vue|svelte|astro|py|rb|php|go|prisma|sql)$|(?:^|\/)(?:package\.json|composer\.json|Gemfile|pyproject\.toml|requirements[\w.-]*\.txt|vercel\.json|supabase\/config\.toml|[tj]sconfig(?:\.[\w-]+)?\.json|crontab|[\w.-]+\.cron|\.?env\.(?:example|sample|template|dist)|\.env\.\w+\.(?:example|sample)|(?:docker-)?compose[\w.-]*\.ya?ml)$|^\.nvmrc$|^README[^/]*$|^\.github\/workflows\/[^/]+\.ya?ml$/i;
/** The files the map can't do without come first, in case the cap is reached. */
const FIRST = /(?:^|\/)(?:package\.json|schema\.prisma|vercel\.json|crontab|\.?env\.\w+|\.env\.\w+\.\w+)$|^README|compose|^\.github|\.prisma$|(?:^|\/)(?:route|\+server|urls|models)\.\w+$/i;
/**
 * What phone apps, and the servers the map reads but no check does, are written in. Kept apart from
 * the files above: the checks that take those count them and judge them as web code.
 */
const APP_WANTED = /\.(?:swift|kt|java|dart|entitlements|xcconfig|gradle|gradle\.kts|versions\.toml)$|\.xcconfig\.\w{1,12}$|\.xcodeproj\/project\.pbxproj$|\.xcscheme$|\.xcdatamodel\/contents$|(?:^|\/)(?:Podfile|Podfile\.lock|Package\.resolved|project\.ya?ml|pubspec\.yaml|AndroidManifest\.xml|[\w-]*Info\.plist|app\.json|pom\.xml|go\.mod|application[\w-]*\.(?:ya?ml|properties)|\.xcode-version|\.fvmrc|\.fvm\/fvm_config\.json|\.ruby-version|\.python-version)$|\/res\/navigation[\w-]*\/[^/]+\.xml$/;
/** Left by a build, or a library's own. */
const APP_SKIP = /(?:^|\/)(?:Carthage|\.build|DerivedData|\.dart_tool|\.gradle|\.symlinks|ephemeral|third_party|SourcePackages)\/|\.(?:g|freezed|gr|mocks)\.dart$|\.pb\.\w+$|\/src\/(?:test|androidTest)\//;
const APP_FIRST = /\.(?:gradle|kts|toml|entitlements|xcconfig|pbxproj|plist|xml|mod|yaml|yml|json|lock|resolved)$|(?:^|\/)Podfile$/;
const MAX_APP_FILES = 5_000;
const MAX_APP_BYTES = 30_000_000;
/** One Xcode project file lists every source file, so a big app's is a few megabytes. */
const MAX_APP_FILE = 4_000_000;
const MAX_FILES = 8_000;
const MAX_BYTES = 60_000_000;
const MAX_FILE = 600_000;

/** What was read from a checkout, for the map and for the checks that need the whole code. */
export interface CheckoutFiles {
  files: Map<string, string>;
  /** Files worth reading, whether or not they were. */
  of: number;
  /** The size limit was reached before the end. */
  partRead: boolean;
  /** The same, for the map alone. No check may read these: see `APP_WANTED`. */
  app?: { files: Map<string, string>; of: number; partRead: boolean };
}

async function readSome(dir: string, wanted: string[], max: { files: number; bytes: number; file: number }): Promise<{ files: Map<string, string>; of: number; partRead: boolean }> {
  const files = new Map<string, string>();
  let bytes = 0;
  let next = 0;
  const worker = async () => {
    while (next < wanted.length && next < max.files && bytes < max.bytes) {
      const path = wanted[next++];
      const at = join(dir, path);
      const size = await lstat(at).then((s) => (s.isFile() ? s.size : -1)).catch(() => -1);
      if (size < 0 || size > max.file) continue;
      const text = await readFile(at, "utf8").catch(() => null);
      if (text === null) continue;
      bytes += size;
      files.set(path, squash(text));
    }
  };
  await Promise.all(Array.from({ length: 16 }, worker));
  // In the order asked for and not the order the disk answered, so the same code always makes the same map.
  return { files: new Map(wanted.flatMap((p) => { const t = files.get(p); return t === undefined ? [] : [[p, t] as const]; })), of: wanted.length, partRead: next < wanted.length };
}

/** A WordPress theme says what it is at the top of its stylesheet. Any other stylesheet says nothing here. */
const isTheme = (path: string, all: ReadonlySet<string>) => /(?:^|\/)style\.css$/.test(path) && ["functions.php", "index.php", "theme.json", "templates/index.html"].some((f) => all.has(path.slice(0, -"style.css".length) + f));

export async function readCheckout(dir: string, paths: string[]): Promise<CheckoutFiles> {
  const firstOf = (list: string[], first: RegExp) => list.sort((a, b) => Number(first.test(b)) - Number(first.test(a)));
  const wanted = firstOf(paths.filter((p) => WANTED.test(p) && !SKIP.test(p)), FIRST);
  const read = await readSome(dir, wanted, { files: MAX_FILES, bytes: MAX_BYTES, file: MAX_FILE });
  const every = new Set(paths);
  const more = firstOf(paths.filter((p) => !WANTED.test(p) && !SKIP.test(p) && !APP_SKIP.test(p) && (APP_WANTED.test(p) || isTheme(p, every))), APP_FIRST);
  return more.length ? { ...read, app: await readSome(dir, more, { files: MAX_APP_FILES, bytes: MAX_APP_BYTES, file: MAX_APP_FILE }) } : read;
}

/** `onGuards` hears what was found in front of every route, for the check that compares them. */
export function productMapFromFiles(repo: { owner: string; repo: string }, paths: string[], read: CheckoutFiles, onGuards?: (found: RouteGuards) => void): ProductMap {
  const { files, partRead } = read;
  const protect = (api: MapRoute[]) => { const found = readRouteGuards(api, files, paths); onGuards?.(found); return withGuards(api, found); };
  // Said only from the whole code: a guard in a file that was not read would look like no guard.
  const map = buildProductMap({ ...repo, paths, files, ...(read.app ? { more: read.app.files } : {}), truncated: false, ...(partRead ? {} : { protect }) });
  // Only files that could say something count: pictures and tests were never going to be read.
  const part = partRead || Boolean(read.app?.partRead);
  return { ...map, routesComplete: !part, read: { files: files.size + (read.app?.files.size ?? 0), of: read.of + (read.app?.of ?? 0), truncated: part } };
}
