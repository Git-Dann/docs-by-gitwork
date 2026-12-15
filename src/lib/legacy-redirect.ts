/**
 * Old app URLs keep working after a page moves: a redirect stub at the old path sends the
 * reader to the new one WITH the query string, so a filtered link (`?status=RECHECK_DUE`)
 * or a notification deep link lands on the same view rather than a bare page.
 *
 * Pure, so it can be unit-tested. Used by the /app/codeclear/archived stub (CLAUDE.md §87).
 *
 * Most old /app paths are redirected by next.config.ts instead (§371), which carries the query
 * string across by itself; the map of where each one went, and the test that every one lands, are
 * there and in src/__tests__/legacy-app-redirects.test.ts. A stub page is only for a redirect a
 * config entry can't express exactly.
 */

export type SearchParamsRecord = Record<string, string | string[] | undefined>;

/** `target` with every search param from the old URL appended, in order. */
export function withSearch(target: string, searchParams: SearchParamsRecord | undefined): string {
  if (!searchParams) return target;
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(searchParams)) {
    if (value === undefined) continue;
    for (const v of Array.isArray(value) ? value : [value]) query.append(key, v);
  }
  const qs = query.toString();
  if (!qs) return target;
  return `${target}${target.includes("?") ? "&" : "?"}${qs}`;
}
