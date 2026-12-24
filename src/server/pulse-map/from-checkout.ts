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
}

export async function readCheckout(dir: string, paths: string[]): Promise<CheckoutFiles> {
  const wanted = paths.filter((p) => WANTED.test(p) && !SKIP.test(p)).sort((a, b) => Number(FIRST.test(b)) - Number(FIRST.test(a)));
  const files = new Map<string, string>();
  let bytes = 0;
  let next = 0;
  const worker = async () => {
    while (next < wanted.length && next < MAX_FILES && bytes < MAX_BYTES) {
      const path = wanted[next++];
      const at = join(dir, path);
      const size = await lstat(at).then((s) => (s.isFile() ? s.size : -1)).catch(() => -1);
      if (size < 0 || size > MAX_FILE) continue;
      const text = await readFile(at, "utf8").catch(() => null);
      if (text === null) continue;
      bytes += size;
      files.set(path, squash(text));
    }
  };
  await Promise.all(Array.from({ length: 16 }, worker));
  return { files, of: wanted.length, partRead: next < wanted.length };
}

/** `onGuards` hears what was found in front of every route, for the check that compares them. */
export function productMapFromFiles(repo: { owner: string; repo: string }, paths: string[], read: CheckoutFiles, onGuards?: (found: RouteGuards) => void): ProductMap {
  const { files, partRead } = read;
  const protect = (api: MapRoute[]) => { const found = readRouteGuards(api, files, paths); onGuards?.(found); return withGuards(api, found); };
  // Said only from the whole code: a guard in a file that was not read would look like no guard.
  const map = buildProductMap({ ...repo, paths, files, truncated: false, ...(partRead ? {} : { protect }) });
  // Only files that could say something count: pictures and tests were never going to be read.
  return { ...map, routesComplete: !partRead, read: { files: files.size, of: read.of, truncated: partRead } };
}
