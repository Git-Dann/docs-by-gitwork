/**
 * Support windows for what Foundry runs on (§248), from endoflife.date. Pure: the fetch lives in
 * registry.ts. The thresholds are the point: a line whose security support ends within 90 days is
 * a warning, within 180 a notice, so a date like Next 15's 31 Jan 2027 is on screen long before it
 * arrives rather than found in an audit after.
 */
import type { EolCycle } from "@/server/system/registry";
import type { EolInfo, EolStatus } from "@/server/system/types";

export const EOL_WARN_DAYS = 90;
export const EOL_NOTICE_DAYS = 180;
const DAY_MS = 86_400_000;

/** Whole days from `now` to the end of `isoDate` (UTC); negative once it has passed. */
export function daysUntil(isoDate: string, now: Date): number | null {
  const t = Date.parse(`${isoDate.slice(0, 10)}T23:59:59Z`);
  if (Number.isNaN(t)) return null;
  return Math.floor((t - now.getTime()) / DAY_MS);
}

/** "ended" once past, "soon" within 90 days, "approaching" within 180, else "ok". */
export function eolStatusFor(eol: string | boolean | undefined, now: Date): { status: EolStatus; daysLeft: number | null } {
  if (eol === true) return { status: "ended", daysLeft: null };
  if (eol === false) return { status: "no-date", daysLeft: null };
  if (typeof eol !== "string") return { status: "unknown", daysLeft: null };
  const daysLeft = daysUntil(eol, now);
  if (daysLeft === null) return { status: "unknown", daysLeft: null };
  if (daysLeft < 0) return { status: "ended", daysLeft };
  if (daysLeft <= EOL_WARN_DAYS) return { status: "soon", daysLeft };
  if (daysLeft <= EOL_NOTICE_DAYS) return { status: "approaching", daysLeft };
  return { status: "ok", daysLeft };
}

/**
 * The release line a version belongs to: "major.minor" when the product numbers its lines that
 * way, else the major ("22.23.5" → "22", "17.6" → "17", "15.5.29" → "15").
 */
export function findCycle(cycles: readonly EolCycle[], version: string): EolCycle | null {
  const m = /^v?(\d+)(?:\.(\d+))?/.exec(version.trim());
  if (!m) return null;
  const majorMinor = m[2] !== undefined ? `${m[1]}.${m[2]}` : null;
  return cycles.find((c) => majorMinor !== null && c.cycle === majorMinor) ?? cycles.find((c) => c.cycle === m[1]) ?? null;
}

/** The newest line by number ("26" over "24", "17.1" over "17"), ignoring any that aren't numeric. */
function newestCycle(cycles: readonly EolCycle[]): string | null {
  const parts = (c: string) => c.split(".").map(Number);
  let best: string | null = null;
  for (const c of cycles) {
    if (!/^\d+(\.\d+)*$/.test(c.cycle)) continue;
    if (best === null) {
      best = c.cycle;
      continue;
    }
    const [a, b] = [parts(c.cycle), parts(best)];
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      const d = (a[i] ?? 0) - (b[i] ?? 0);
      if (d !== 0) {
        if (d > 0) best = c.cycle;
        break;
      }
    }
  }
  return best;
}

const PRODUCT_PAGE: Record<string, string> = {
  nodejs: "https://endoflife.date/nodejs",
  postgresql: "https://endoflife.date/postgresql",
  nextjs: "https://endoflife.date/nextjs",
};

export function eolInfo(product: string, version: string | null, cycles: readonly EolCycle[] | null, now: Date, error?: string): EolInfo {
  const url = PRODUCT_PAGE[product] ?? `https://endoflife.date/${product}`;
  const empty: EolInfo = {
    product,
    cycle: null,
    endsOn: null,
    activeSupportEndsOn: null,
    status: "unknown",
    daysLeft: null,
    latestInCycle: null,
    newestCycle: null,
    url,
    error: error ?? null,
  };
  if (!cycles || !version) return empty;
  const cycle = findCycle(cycles, version);
  if (!cycle) return { ...empty, newestCycle: newestCycle(cycles), error: error ?? `No ${product} line matches ${version}.` };
  const { status, daysLeft } = eolStatusFor(cycle.eol, now);
  return {
    ...empty,
    cycle: cycle.cycle,
    endsOn: typeof cycle.eol === "string" ? cycle.eol : null,
    activeSupportEndsOn: typeof cycle.support === "string" ? cycle.support : null,
    status,
    daysLeft,
    latestInCycle: cycle.latest ?? null,
    newestCycle: newestCycle(cycles),
  };
}
