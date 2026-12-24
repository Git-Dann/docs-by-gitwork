import type { VulnerablePackage } from "@/types/code-health";

/**
 * How likely each published flaw is to be attacked, from FIRST's Exploit Prediction Scoring
 * System (api.first.org, free, no key, updated daily). Severity says how bad it would be;
 * this says how likely it is, which is what decides which of forty upgrades to do first.
 * Only CVE ids are sent.
 */
const EPSS_API = "https://api.first.org/data/v1/epss";
const BATCH = 80;
const MAX_CVES = 400;
const TIMEOUT_MS = 8_000;

/** Adds `epss` to every advisory with a CVE. False when it could not be read, and nothing is guessed. */
export async function addEpss(packages: VulnerablePackage[], fetchImpl: typeof fetch = fetch): Promise<boolean> {
  const cveOf = (a: VulnerablePackage["advisories"][number]) => [a.id, ...a.aliases].find((x) => /^CVE-\d{4}-\d{4,}$/.test(x));
  const cves = [...new Set(packages.flatMap((p) => p.advisories.map(cveOf)).filter((c): c is string => Boolean(c)))].slice(0, MAX_CVES);
  if (cves.length === 0) return true;
  const scores = new Map<string, number>();
  try {
    for (let i = 0; i < cves.length; i += BATCH) {
      const res = await fetchImpl(`${EPSS_API}?cve=${cves.slice(i, i + BATCH).join(",")}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!res.ok) return false;
      const body = (await res.json()) as { data?: { cve?: string; epss?: string }[] };
      if (!Array.isArray(body?.data)) return false;
      for (const row of body.data) {
        const n = Number(row?.epss);
        if (row?.cve && n >= 0 && n <= 1) scores.set(row.cve, n);
      }
    }
  } catch {
    return false;
  }
  for (const p of packages) {
    for (const a of p.advisories) {
      const s = scores.get(cveOf(a) ?? "");
      if (s !== undefined) a.epss = s;
    }
  }
  return true;
}
