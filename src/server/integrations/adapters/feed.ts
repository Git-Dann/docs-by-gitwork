/**
 * Any JSON or CSV address (CLAUDE.md §445). A person typed this one, so it goes through the same
 * SSRF guard as Pulse and Dispatch's links: public addresses only, every redirect re-checked, and
 * with a header attached, never to another host.
 */

import { parseChoices } from "@/lib/integrations/columns";
import { columnNames, FEED_MAX_ITEMS, feedRows, parseFeed } from "@/lib/integrations/feed-map";
import { fetchScannableUrl, UrlNotScannableError } from "@/server/pulse-lite/url-guard";
import { ProviderError, type ProviderAdapter } from "@/server/integrations/adapters/types";

const TIMEOUT_MS = 30_000;

async function fetchFeed(secrets: Record<string, string>): Promise<string> {
  const headers: Record<string, string> = { Accept: "application/json, text/csv;q=0.9, */*;q=0.5", "User-Agent": "Foundry/1.0" };
  if (secrets.authorization) headers.Authorization = secrets.authorization;
  let res: Response;
  try {
    res = await fetchScannableUrl(secrets.url ?? "", { headers, signal: AbortSignal.timeout(TIMEOUT_MS) }, {}, { sameOriginRedirectsOnly: Boolean(secrets.authorization) });
  } catch (err) {
    if (err instanceof UrlNotScannableError) throw new ProviderError(err.message.replace(/scanned/g, "used").replace("to scan", "to read from"), false, 400);
    throw new ProviderError("That address couldn't be reached.");
  }
  if (res.status === 401 || res.status === 403) throw new ProviderError("That address needs a sign-in, or the Authorization header was refused.", true, 422);
  if (!res.ok) throw new ProviderError(`That address answered with an error (${res.status}).`);
  return res.text();
}

async function readFeed(secrets: Record<string, string>, config?: unknown, note?: (m: string) => void) {
  const out = parseFeed(await fetchFeed(secrets), parseChoices(config));
  if ("error" in out) throw new ProviderError(out.error, false, 422);
  if (out.skipped) note?.(`${out.skipped} ${out.skipped === 1 ? "row was" : "rows were"} skipped: no title, or the same id twice.`);
  if (out.truncated) note?.(`Only the first ${FEED_MAX_ITEMS.toLocaleString("en-GB")} items were read.`);
  return out.items;
}

export const feedAdapter: ProviderAdapter = {
  provider: "FEED",
  oldestFirst: false,
  async account() {
    return null;
  },
  async listScopes({ secrets }) {
    const items = await readFeed(secrets);
    const u = new URL(/^https?:/i.test(secrets.url) ? secrets.url : `https://${secrets.url}`);
    // The path can hold a private key (a published sheet's does), so only the site is named.
    return [{ id: "feed", name: `${u.hostname} (${items.length} ${items.length === 1 ? "item" : "items"})`, url: null, groupId: "feed", groupName: u.hostname }];
  },
  async columns({ secrets }) {
    const rows = feedRows(await fetchFeed(secrets));
    if (!Array.isArray(rows)) throw new ProviderError(rows.error, false, 422);
    return { columns: columnNames(rows).map((name) => ({ name, kind: "other" as const })) };
  },
  // Always the whole list: a feed's own "updated" can't be relied on, and unchanged items cost
  // the engine nothing to write.
  async *items({ secrets, config, note }) {
    yield* await readFeed(secrets, config, note);
  },
};
