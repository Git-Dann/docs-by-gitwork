/**
 * JSON over HTTPS to a tool's own API (CLAUDE.md §445): a timeout, a wait when it asks us to slow
 * down, and errors in words. The host is always one this code names, never one a person typed
 * (that is the feed adapter's job, behind the SSRF guard). Keys go in headers, never in an
 * address, and never into an error message.
 */

import { asArray, asObject, prop, text } from "@/lib/integrations/item";
import { ProviderError, ReadOnlyKeyError, RefusedError } from "@/server/integrations/adapters/types";

const TIMEOUT_MS = 30_000;
const MAX_WAIT_MS = 30_000;
const ATTEMPTS = 4;

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/** How long to wait before trying again, or null when this isn't a "slow down". */
export function retryWait(res: Pick<Response, "status" | "headers">, attempt: number, now = Date.now()): number | null {
  const limited = res.status === 429 || res.status === 503 || (res.status === 403 && (res.headers.get("x-ratelimit-remaining") === "0" || res.headers.has("retry-after")));
  if (!limited) return null;
  const after = Number(res.headers.get("retry-after"));
  if (Number.isFinite(after) && after > 0) return after * 1000;
  // GitHub gives the second its window resets.
  const reset = Number(res.headers.get("x-ratelimit-reset"));
  if (res.status === 403 && Number.isFinite(reset) && reset > 0) return Math.max(1000, reset * 1000 - now);
  return 2000 * (attempt + 1);
}

/** Why a tool said no, wherever it puts that. A line of plain text will do; a web page won't. */
export function refusalReason(body: string): string | null {
  let doc: unknown;
  try {
    doc = JSON.parse(body);
  } catch {
    const line = body.trim();
    return line && line.length <= 200 && !line.startsWith("<") ? line : null;
  }
  const words = (v: unknown): string | null => {
    if (typeof v === "string") return text(v, 200);
    // GitLab: { title: ["is too long"] }.
    const o = asObject(v);
    const [field, why] = o ? (Object.entries(o).find(([, w]) => Array.isArray(w) && typeof w[0] === "string") ?? []) : [];
    return field && Array.isArray(why) ? text(`${field} ${why[0]}`, 200) : text(prop(v, "message"), 200);
  };
  const first = asArray(prop(doc, "errors"))[0];
  return words(first) ?? words(prop(doc, "message")) ?? words(prop(doc, "error_message")) ?? words(prop(doc, "error")) ?? words(prop(doc, "err"));
}

/**
 * `write`: a change rather than a question (§452). A "no" is then about the change, in the tool's
 * own words, and a refused key is one that can only read: we'd just read with it. `once`: it makes
 * something, so an answer that leaves it open whether it did is never asked again.
 */
export async function apiJson<T>(
  label: string,
  url: string,
  init: { headers: Record<string, string>; method?: string; body?: unknown; write?: boolean; errorsInBody?: boolean; once?: boolean },
): Promise<T> {
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    let res: Response;
    try {
      res = await fetch(url, {
        method: init.method ?? "GET",
        headers: { Accept: "application/json", ...(init.body === undefined ? {} : { "Content-Type": "application/json" }), ...init.headers },
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
        // The key goes only to the host we named.
        redirect: "manual",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (err) {
      const slow = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
      throw new ProviderError(slow ? `${label} took too long to answer.` : `${label} couldn't be reached.`);
    }
    if (init.once && res.status === 503) throw new ProviderError(`${label} answered with an error (503).`, false, 502, 503);
    // GitHub can say "slow down" with nothing but words.
    const denied = res.status === 403 ? await res.clone().text().catch(() => "") : "";
    const wait = /rate limit/i.test(denied) ? (retryWait(res, attempt) ?? MAX_WAIT_MS + 1) : retryWait(res, attempt);
    if (wait !== null) {
      await res.body?.cancel().catch(() => undefined);
      // A long wait is the next run's problem: this one stops and says why.
      if (wait > MAX_WAIT_MS || attempt === ATTEMPTS - 1) throw new ProviderError(`${label} asked us to slow down. The next sync will carry on.`, false, 503);
      await sleep(wait);
      continue;
    }
    // GraphQL explains a 400 in its answer, like any other.
    if (init.errorsInBody && res.status === 400) {
      const doc: unknown = await res.json().catch(() => null);
      if (asArray(prop(doc, "errors")).length) return doc as T;
    }
    if (init.write && (res.status === 401 || res.status === 403)) throw new ReadOnlyKeyError(label, res.status);
    // Somebody else was saving it at that moment.
    if (init.write && res.status === 409 && init.method !== "POST") throw new ProviderError(`${label} was busy with that item. The next sync will try again.`, false, 502, 409);
    if (init.write && res.status >= 300 && res.status < 500 && res.status !== 408) throw new RefusedError(label, refusalReason(await res.text().catch(() => "")), res.status);
    if (res.status === 401) throw new ProviderError(`${label} refused the key. It may have been deleted or have expired.`, true, 422, 401);
    if (res.status === 403) throw new ProviderError(`${label} says this key can't see that. Check what the key is allowed to read.`, true, 422, 403);
    if (res.status === 404 || res.status === 410 || (res.status >= 300 && res.status < 400)) throw new ProviderError(`${label} can't find that. It may have been moved or deleted, or the key can't see it.`, false, 422, res.status);
    if (!res.ok) throw new ProviderError(`${label} answered with an error (${res.status}).`, false, 502, res.status);
    if (res.status === 204) return null as T;
    try {
      return (await res.json()) as T;
    } catch {
      throw new ProviderError(`${label} sent something that couldn't be read.`);
    }
  }
  throw new ProviderError(`${label} asked us to slow down. The next sync will carry on.`, false, 503);
}

/** Null when the tool says it isn't there (moved, deleted, or out of the key's sight). */
export async function orGone<T>(asked: Promise<T>): Promise<T | null> {
  try {
    return await asked;
  } catch (err) {
    if (err instanceof ProviderError && err.http !== null && [301, 404, 410].includes(err.http)) return null;
    throw err;
  }
}
