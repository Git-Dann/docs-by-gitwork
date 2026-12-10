/**
 * Public, unauthenticated lookups for Settings → Dependencies (§248): the npm registry and
 * endoflife.date. Only package names and versions leave the server — never anything about the
 * workspace, its users or its data.
 *
 * Every call has a timeout and none of them throws past `fetchJson`'s caller: a failure becomes
 * "couldn't check" on that row, never a broken page.
 */

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

const REGISTRY = "https://registry.npmjs.org";
export const DEFAULT_TIMEOUT_MS = 8_000;

export async function fetchJson<T>(
  url: string,
  opts: { fetchImpl?: FetchLike; method?: "GET" | "POST"; body?: unknown; timeoutMs?: number } = {},
): Promise<T> {
  const f = opts.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  try {
    const res = await f(url, {
      method: opts.method ?? "GET",
      headers: {
        accept: "application/json",
        ...(opts.body !== undefined ? { "content-type": "application/json" } : {}),
      },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      signal: controller.signal,
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as T;
  } catch (err) {
    if (controller.signal.aborted) throw new Error("timed out");
    throw err instanceof Error ? err : new Error(String(err));
  } finally {
    clearTimeout(timer);
  }
}

/** Run `fn` over `items`, at most `limit` at a time, keeping the input order. */
export async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  });
  await Promise.all(workers);
  return out;
}

/** "@scope/name" → "@scope%2fname", the form the registry's URLs expect. */
export function escapePackageName(name: string): string {
  return name.startsWith("@") ? `@${encodeURIComponent(name.slice(1))}` : encodeURIComponent(name);
}

export function npmPageUrl(name: string): string {
  return `https://www.npmjs.com/package/${name}?activeTab=versions`;
}

/** A package's dist-tags: `{ latest: "1.6.3", beta: "…" }`. The small endpoint, not the packument. */
export function fetchDistTags(name: string, fetchImpl?: FetchLike): Promise<Record<string, string>> {
  return fetchJson<Record<string, string>>(`${REGISTRY}/-/package/${escapePackageName(name)}/dist-tags`, { fetchImpl });
}

type RepositoryField = string | { type?: string; url?: string; directory?: string } | undefined;

/** The manifest of the `latest` version: only its repository field is used, for a releases link. */
export async function fetchRepository(name: string, fetchImpl?: FetchLike): Promise<RepositoryField> {
  const m = await fetchJson<{ repository?: RepositoryField }>(`${REGISTRY}/${escapePackageName(name)}/latest`, { fetchImpl });
  return m.repository;
}

/**
 * A GitHub releases page from a package.json `repository`, in any of the forms npm accepts:
 * "github:o/r", "o/r", "git+https://github.com/o/r.git", "git@github.com:o/r.git", or an object.
 * Null when it isn't on GitHub (the npm page is the fallback).
 */
export function releasesUrl(repository: RepositoryField): string | null {
  const raw = typeof repository === "string" ? repository : repository?.url;
  if (!raw) return null;
  const short = /^(?:github:)?([\w.-]+)\/([\w.-]+)$/.exec(raw.trim());
  if (short) return `https://github.com/${short[1]}/${short[2].replace(/\.git$/, "")}/releases`;
  const m = /github\.com[/:]([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:[#/?].*)?$/.exec(raw.trim());
  return m ? `https://github.com/${m[1]}/${m[2]}/releases` : null;
}

/** Raw advisories by package name, as the bulk endpoint returns them. */
export type BulkAdvisoryResponse = Record<
  string,
  Array<{ id: number | string; url?: string; title?: string; severity?: string; vulnerable_versions?: string }>
>;

/** The endpoint `npm audit` uses: `{ name: [versions] }` in, matching advisories out. */
export function fetchBulkAdvisories(query: Record<string, string[]>, fetchImpl?: FetchLike): Promise<BulkAdvisoryResponse> {
  return fetchJson<BulkAdvisoryResponse>(`${REGISTRY}/-/npm/v1/security/advisories/bulk`, {
    fetchImpl,
    method: "POST",
    body: query,
    timeoutMs: 15_000,
  });
}

export interface EolCycle {
  cycle: string;
  eol?: string | boolean;
  support?: string | boolean;
  lts?: string | boolean;
  latest?: string;
  releaseDate?: string;
}

/** endoflife.date's release lines for a product ("nodejs", "postgresql", "nextjs"). */
export function fetchEolCycles(product: string, fetchImpl?: FetchLike): Promise<EolCycle[]> {
  return fetchJson<EolCycle[]>(`https://endoflife.date/api/${encodeURIComponent(product)}.json`, { fetchImpl });
}
