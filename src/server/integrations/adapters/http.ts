/**
 * JSON over HTTPS to a tool's own API (CLAUDE.md §443): a timeout, a wait when it asks us to slow
 * down, and errors in words. The host is always one this code names, never one a person typed
 * (that is the feed adapter's job, behind the SSRF guard). Keys go in headers, never in an
 * address, and never into an error message.
 */

import { ProviderError } from "@/server/integrations/adapters/types";

const TIMEOUT_MS = 30_000;
const MAX_WAIT_MS = 30_000;
const ATTEMPTS = 4;

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/** How long to wait before trying again, or null when this isn't a "slow down". */
export function retryWait(res: Pick<Response, "status" | "headers">, attempt: number, now = Date.now()): number | null {
  const limited = res.status === 429 || res.status === 503 || (res.status === 403 && res.headers.get("x-ratelimit-remaining") === "0");
  if (!limited) return null;
  const after = Number(res.headers.get("retry-after"));
  if (Number.isFinite(after) && after > 0) return after * 1000;
  // GitHub gives the second its window resets.
  const reset = Number(res.headers.get("x-ratelimit-reset"));
  if (res.status === 403 && Number.isFinite(reset) && reset > 0) return Math.max(1000, reset * 1000 - now);
  return 2000 * (attempt + 1);
}

export async function apiJson<T>(
  label: string,
  url: string,
  init: { headers: Record<string, string>; method?: string; body?: unknown },
): Promise<T> {
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    let res: Response;
    try {
      res = await fetch(url, {
        method: init.method ?? "GET",
        headers: { Accept: "application/json", ...(init.body === undefined ? {} : { "Content-Type": "application/json" }), ...init.headers },
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
        // The key goes only to the host we named.
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (err) {
      const slow = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
      throw new ProviderError(slow ? `${label} took too long to answer.` : `${label} couldn't be reached.`);
    }
    const wait = retryWait(res, attempt);
    if (wait !== null) {
      await res.body?.cancel().catch(() => undefined);
      // A long wait is the next run's problem: this one stops and says why.
      if (wait > MAX_WAIT_MS || attempt === ATTEMPTS - 1) throw new ProviderError(`${label} asked us to slow down. The next sync will carry on.`, false, 503);
      await sleep(wait);
      continue;
    }
    if (res.status === 401) throw new ProviderError(`${label} refused the key. It may have been deleted or have expired.`, true, 422);
    if (res.status === 403) throw new ProviderError(`${label} says this key can't see that. Check what the key is allowed to read.`, true, 422);
    if (res.status === 404) throw new ProviderError(`${label} can't find that. It may have been deleted, or the key can't see it.`, false, 422);
    if (!res.ok) throw new ProviderError(`${label} answered with an error (${res.status}).`);
    try {
      return (await res.json()) as T;
    } catch {
      throw new ProviderError(`${label} sent something that couldn't be read.`);
    }
  }
  throw new ProviderError(`${label} asked us to slow down. The next sync will carry on.`, false, 503);
}
